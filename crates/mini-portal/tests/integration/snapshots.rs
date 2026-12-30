//! Shared read-only snapshots (E1): create, scope, secrets, expiry, org visibility, revocation, audit.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn snaps(org: &str) -> String {
    format!("/orgs/{org}/snapshots")
}

fn body(title: &str) -> Value {
    json!({"title": title, "kind": "conversation", "content": "User: hello\nAssistant: hi there"})
}

fn token_of(v: &Value) -> String {
    v["token"].as_str().unwrap().to_string()
}

fn audit_actions(p: &TestPortal, c: &Crew) -> Vec<String> {
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=snapshot&limit=100", c.w.org), &c.w.op));
    a["audit"].as_array().unwrap().iter().map(|r| r["action"].as_str().unwrap().to_string()).collect()
}

#[test]
fn a_member_shares_a_snapshot_that_org_members_open_read_only() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let made = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Release chat", "kind": "conversation", "content": "User: ship?\nAssistant: yes", "visibility": "org"})));
    let token = token_of(&made);
    assert_eq!(made["path"], format!("/portal/v1/snapshots/{token}"));
    assert_eq!(made["snapshot"]["visibility"], "org");
    assert_eq!(made["snapshot"]["createdBy"]["name"], "rahul");
    assert_eq!(made["redactions"], 0);
    // default expiry: 30 days
    let (at, exp) = (made["snapshot"]["createdAt"].as_i64().unwrap(), made["snapshot"]["expiresAt"].as_i64().unwrap());
    assert_eq!(exp - at, 30 * 24 * 3600 * 1000);

    // another member (not even in Engineering) opens it: content, read-only flag, no token or hash
    let open = p.ok(p.get(&format!("/snapshots/{token}"), &c.outsider));
    assert_eq!(open["content"], "User: ship?\nAssistant: yes");
    assert_eq!(open["readOnly"], true);
    assert_eq!(open["snapshot"]["title"], "Release chat");
    assert!(!open.to_string().contains(&token), "the link is never echoed back");
    // anonymous: asked to sign in; a stranger from outside the org: not found
    assert_eq!(p.call("GET", &format!("/snapshots/{token}"), None, None).0, 401);
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    assert_eq!(p.get(&format!("/snapshots/{token}"), &stranger).0, 404);
    assert_eq!(p.get("/snapshots/not-a-real-token", &c.rahul).0, 404);
    // a stale token is still told to sign in
    assert_eq!(p.get(&format!("/snapshots/{token}"), "bogus").0, 401);

    // the list shows metadata only
    let list = p.ok(p.get(&snaps(org), &c.priya));
    assert_eq!(list["snapshots"].as_array().unwrap().len(), 1);
    assert!(list["snapshots"][0].get("content").is_none());
    assert!(list.to_string().find("token").is_none());

    // guests cannot share, non-members cannot see the org's list
    assert_eq!(p.post(&snaps(org), &c.lena, body("nope")).0, 403);
    assert_eq!(p.get(&snaps(org), &stranger).0, 404);
    assert_eq!(p.post(&snaps(org), &stranger, body("nope")).0, 404);
    assert_eq!(audit_actions(&p, &c), ["snapshot.create"]);
}

#[test]
fn link_snapshots_open_without_signing_in_but_org_ones_do_not() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let link = token_of(&p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Public-ish", "kind": "report", "content": "Quarterly numbers", "visibility": "link"}))));
    let (st, v) = (p.call("GET", &format!("/snapshots/{link}"), None, None).0, p.call("GET", &format!("/snapshots/{link}"), None, None).1);
    assert_eq!(st, 200, "{v}");
    assert_eq!(v["content"], "Quarterly numbers");
    assert_eq!(v["snapshot"]["visibility"], "link");
    // the creator's address is not part of what an anonymous reader gets
    assert!(!v.to_string().contains("rahul@acme.test"));
}

#[test]
fn workspace_snapshots_stay_with_the_people_who_can_see_the_workspace() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    // the creator must be able to see the scope
    assert_eq!(p.post(&snaps(org), &c.outsider, json!({"title": "x", "kind": "note", "content": "c", "workspaceId": c.w.eng})).0, 404);
    let made = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Eng only", "kind": "run", "content": "run log", "workspaceId": c.w.eng})));
    assert_eq!(made["snapshot"]["workspaceId"], c.w.eng.as_str());
    let token = token_of(&made);
    assert_eq!(p.get(&format!("/snapshots/{token}"), &c.priya).0, 200);
    assert_eq!(p.get(&format!("/snapshots/{token}"), &c.lena).0, 200, "a guest of the workspace may read it");
    assert_eq!(p.get(&format!("/snapshots/{token}"), &c.w.op).0, 200, "org admins see every workspace");
    assert_eq!(p.get(&format!("/snapshots/{token}"), &c.outsider).0, 404, "an org member outside the workspace does not");
    // and it is not in the outsider's list
    assert!(p.ok(p.get(&snaps(org), &c.outsider))["snapshots"].as_array().unwrap().is_empty());
    assert_eq!(p.ok(p.get(&snaps(org), &c.priya))["snapshots"].as_array().unwrap().len(), 1);
    // a project implies its workspace; a project from elsewhere is refused
    let pm = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Project", "kind": "note", "content": "c", "projectId": c.w.project})));
    assert_eq!(pm["snapshot"]["workspaceId"], c.w.eng.as_str());
    assert_eq!(pm["snapshot"]["projectId"], c.w.project.as_str());
    assert_eq!(p.post(&snaps(org), &c.rahul, json!({"title": "x", "kind": "note", "content": "c", "projectId": c.w.project, "workspaceId": c.w.support})).0, 400);
}

#[test]
fn news_of_a_snapshot_goes_only_to_the_people_who_can_open_it() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let news = |token: &str| -> Vec<String> {
        let all = p.ok(p.get(&format!("/orgs/{org}/events?since=0&limit=500"), token));
        let of = |e: &&Value| e["type"].as_str().unwrap().starts_with("snapshot.");
        let said = |e: &Value| format!("{} {}", e["type"].as_str().unwrap(), e["data"]["title"].as_str().unwrap());
        all["events"].as_array().unwrap().iter().filter(of).map(said).collect()
    };
    let share = |title: &str, place: Value| {
        let mut b = json!({"title": title, "kind": "note", "content": "c", "visibility": "org"});
        b.as_object_mut().unwrap().extend(place.as_object().unwrap().clone());
        p.ok(p.post(&snaps(org), &c.rahul, b))["snapshot"]["id"].as_str().unwrap().to_string()
    };
    let project = share("Launch plan", json!({"projectId": c.w.project}));
    let team = share("Team notes", json!({"workspaceId": c.w.eng}));
    share("For everyone", json!({}));
    for id in [&project, &team] {
        p.ok(p.call("DELETE", &format!("{}/{id}", snaps(org)), Some(&c.rahul), None));
    }

    let all = ["snapshot.created Launch plan", "snapshot.created Team notes", "snapshot.created For everyone", "snapshot.revoked Launch plan", "snapshot.revoked Team notes"];
    for reader in [&c.rahul, &c.priya, &c.lena, &c.w.op] {
        assert_eq!(news(reader), all);
    }
    assert_eq!(news(&c.outsider), ["snapshot.created For everyone"], "a member of another workspace hears of neither");
    // a guest of one project hears of that project and not of the rest of its workspace
    let (guest, guest_id) = p.join(&c.w.op, org, "gil@acme.test", "guest", &[]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": guest_id, "role": "viewer"}]})));
    assert_eq!(news(&guest), ["snapshot.created Launch plan", "snapshot.created For everyone", "snapshot.revoked Launch plan"]);
}

#[test]
fn obvious_secrets_are_refused_or_redacted() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let leaks = [
        ("api_key", "Here is my key sk-proj-AbCd1234EfGh5678IjKl9012 ok"),
        ("github_token", "export GH=ghp_abcdefghijklmnopqrstuvwxyz0123456789"),
        ("slack_token", "SLACK=xoxb-1234567890-abcdefghij"),
        ("aws_access_key", "AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE"),
        ("bearer_token", "curl -H 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature'"),
        ("private_key", "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----"),
    ];
    for (kind, text) in leaks {
        let (st, v) = p.post(&snaps(org), &c.rahul, json!({"title": "Debug session", "kind": "conversation", "content": format!("line one\n{text}\nlast line")}));
        assert_eq!(st, 400, "{kind}: {v}");
        assert_eq!(v["error"]["code"], "invalid_input");
        assert_eq!(v["error"]["detail"]["code"], "secrets_detected");
        assert_eq!(v["error"]["detail"]["findings"][0], json!({"field": "content", "kind": kind, "line": 2}), "{kind}");
        assert!(!v.to_string().contains("AbCd1234") && !v.to_string().contains("wJalr"), "the response never repeats the secret");
    }
    // a secret in the title counts
    let (st, v) = p.post(&snaps(org), &c.rahul, json!({"title": "key sk-proj-AbCd1234EfGh5678IjKl9012", "kind": "note", "content": "fine"}));
    assert_eq!((st, v["error"]["detail"]["findings"][0]["field"].as_str()), (400, Some("title")));
    // nothing was stored by the refusals
    assert!(p.ok(p.get(&snaps(org), &c.rahul))["snapshots"].as_array().unwrap().is_empty());

    // explicit scrubbing keeps the snapshot but replaces the secrets
    let ok = p.ok(p.post(
        &snaps(org),
        &c.rahul,
        json!({"title": "Debug session", "kind": "conversation", "redact": true,
               "content": "token ghp_abcdefghijklmnopqrstuvwxyz0123456789 and AKIAIOSFODNN7EXAMPLE and a normal task-list"}),
    ));
    assert_eq!(ok["redactions"], 2);
    let open = p.ok(p.get(&format!("/snapshots/{}", token_of(&ok)), &c.priya));
    assert_eq!(open["content"], "token [REDACTED:github_token] and [REDACTED:aws_access_key] and a normal task-list");
    // ordinary text that merely looks technical goes through untouched
    p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Notes", "kind": "note", "content": "risk-assessment-framework-for-everything, Bearer tokens, sk-learn"})));
}

#[test]
fn size_expiry_and_field_limits() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let post = |b: Value| p.post(&snaps(org), &c.rahul, b);
    // exactly 512 KB is fine, one byte more is not
    let max = "a".repeat(512 * 1024);
    p.ok(post(json!({"title": "big", "kind": "report", "content": max})));
    let (st, v) = post(json!({"title": "too big", "kind": "report", "content": "a".repeat(512 * 1024 + 1)}));
    assert_eq!(st, 400, "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("512 KB"));
    // expiry bounds: 1 minute .. 365 days
    let year = 365 * 24 * 3600;
    let t = |secs: i64| post(json!({"title": "t", "kind": "note", "content": "c", "expiresInSec": secs}));
    assert_eq!(t(59).0, 400);
    assert_eq!(t(0).0, 400);
    assert_eq!(t(-5).0, 400);
    assert_eq!(t(year + 1).0, 400);
    let longest = p.ok(t(year));
    assert_eq!(longest["snapshot"]["expiresAt"].as_i64().unwrap() - longest["snapshot"]["createdAt"].as_i64().unwrap(), year * 1000);
    p.ok(t(60));
    // other input rules
    assert_eq!(post(json!({"title": "", "kind": "note", "content": "c"})).0, 400);
    assert_eq!(post(json!({"title": "t", "kind": "video", "content": "c"})).0, 400);
    assert_eq!(post(json!({"title": "t", "kind": "note", "content": "   "})).0, 400);
    assert_eq!(post(json!({"title": "t", "kind": "note", "content": "c", "visibility": "world"})).0, 400);
    assert_eq!(post(json!({"kind": "note", "content": "c"})).0, 400);
    for kind in ["conversation", "run", "note", "report"] {
        p.ok(post(json!({"title": kind, "kind": kind, "content": "c"})));
    }
}

#[test]
fn an_expired_link_stops_working_and_drops_out_of_the_list() {
    let dir = tempfile::tempdir().unwrap();
    let mut p = start_at(dir.path(), false, vec![]);
    p._dir = None;
    let c = crew(&p);
    let org = &c.w.org;
    let keep = token_of(&p.ok(p.post(&snaps(org), &c.rahul, body("keeps working"))));
    let made = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "short lived", "kind": "note", "content": "c", "expiresInSec": 60, "visibility": "link"})));
    let token = token_of(&made);
    assert_eq!(p.call("GET", &format!("/snapshots/{token}"), None, None).0, 200);
    // time passes: the clock is the stored expiry, so move it into the past
    let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
    db.execute("UPDATE snapshots SET expires_at = ?1 WHERE id = ?2", rusqlite::params![mini_contract::now_ms() - 1, made["snapshot"]["id"].as_str().unwrap()]).unwrap();
    let (st, v) = p.call("GET", &format!("/snapshots/{token}"), None, None);
    assert_eq!((st, v["error"]["code"].as_str()), (404, Some("not_found")), "{v}");
    assert_eq!(p.get(&format!("/snapshots/{token}"), &c.w.op).0, 404, "not even for the org owner");
    let titles: Vec<String> = p.ok(p.get(&snaps(org), &c.rahul))["snapshots"].as_array().unwrap().iter().map(|s| s["title"].as_str().unwrap().to_string()).collect();
    assert_eq!(titles, ["keeps working"]);
    assert_eq!(p.get(&format!("/snapshots/{keep}"), &c.priya).0, 200);
    p.portal.take();
}

#[test]
fn creators_and_org_admins_revoke_and_it_is_audited() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let mine = p.ok(p.post(&snaps(org), &c.rahul, body("mine")));
    let theirs = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "also rahul's", "kind": "run", "content": "c", "visibility": "link"})));
    let (mine_id, mine_tok) = (mine["snapshot"]["id"].as_str().unwrap().to_string(), token_of(&mine));
    let (theirs_id, theirs_tok) = (theirs["snapshot"]["id"].as_str().unwrap().to_string(), token_of(&theirs));

    // someone else (a plain member) may not; a stranger does not even see it exists
    assert_eq!(p.delete(&format!("{}/{mine_id}", snaps(org)), &c.priya).0, 403);
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    assert_eq!(p.delete(&format!("{}/{mine_id}", snaps(org)), &stranger).0, 404);
    assert_eq!(p.delete(&format!("{}/snap_missing", snaps(org)), &c.rahul).0, 404);
    assert_eq!(p.get(&format!("/snapshots/{mine_tok}"), &c.priya).0, 200);

    // the creator revokes: effective at once
    let r = p.ok(p.delete(&format!("{}/{mine_id}", snaps(org)), &c.rahul));
    assert_eq!((r["ok"].as_bool(), r["alreadyRevoked"].as_bool()), (Some(true), Some(false)));
    assert_eq!(p.get(&format!("/snapshots/{mine_tok}"), &c.priya).0, 404);
    assert_eq!(p.get(&format!("/snapshots/{mine_tok}"), &c.rahul).0, 404);
    // revoking again is harmless and writes nothing
    let again = p.ok(p.delete(&format!("{}/{mine_id}", snaps(org)), &c.rahul));
    assert_eq!(again["alreadyRevoked"], true);

    // an org admin revokes someone else's link snapshot
    assert_eq!(p.call("GET", &format!("/snapshots/{theirs_tok}"), None, None).0, 200);
    p.ok(p.delete(&format!("{}/{theirs_id}", snaps(org)), &c.w.op));
    assert_eq!(p.call("GET", &format!("/snapshots/{theirs_tok}"), None, None).0, 404);
    assert!(p.ok(p.get(&snaps(org), &c.rahul))["snapshots"].as_array().unwrap().is_empty());

    // audit: who created and who revoked what, and no secret or content in it
    let a = p.ok(p.get(&format!("/orgs/{org}/audit?action=snapshot&limit=100"), &c.w.op));
    let rows = a["audit"].as_array().unwrap();
    let mut actions: Vec<&str> = rows.iter().map(|r| r["action"].as_str().unwrap()).collect();
    actions.sort();
    assert_eq!(actions, ["snapshot.create", "snapshot.create", "snapshot.revoke", "snapshot.revoke"]);
    let revoke_by_admin = rows.iter().find(|r| r["action"] == "snapshot.revoke" && r["targetId"] == theirs_id.as_str()).unwrap();
    assert_eq!(revoke_by_admin["actorUserId"], p.ok(p.get("/me", &c.w.op))["user"]["id"]);
    assert_eq!(revoke_by_admin["detail"]["title"], "also rahul's");
    let create = rows.iter().find(|r| r["action"] == "snapshot.create" && r["targetId"] == mine_id.as_str()).unwrap();
    assert_eq!((create["detail"]["kind"].as_str(), create["detail"]["visibility"].as_str()), (Some("conversation"), Some("org")));
    assert!(create["detail"].get("content").is_none());
    assert!(!a.to_string().contains(&mine_tok));
}

#[test]
fn a_project_snapshot_opens_by_id_only_for_people_who_can_view_the_project() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let made = p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Packet", "kind": "report", "content": "{\"type\":\"research-packet\"}", "projectId": c.w.project})));
    let id = made["snapshot"]["id"].as_str().unwrap().to_string();
    let listed = p.ok(p.get(&format!("{}?project={}", snaps(org), c.w.project), &c.priya));
    assert_eq!(listed["snapshots"][0]["id"], id.as_str());
    // a project viewer opens it from the id the list gave them
    let open = p.ok(p.get(&format!("/snapshots/{id}"), &c.priya));
    assert_eq!(open["content"], "{\"type\":\"research-packet\"}");
    assert_eq!(open["readOnly"], true);
    // an org member outside the project, a stranger and an anonymous caller do not
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.outsider).0, 404);
    let (stranger, _) = p.register("stranger2@else.test", "Stranger", None);
    assert_eq!(p.get(&format!("/snapshots/{id}"), &stranger).0, 404);
    assert_eq!(p.call("GET", &format!("/snapshots/{id}"), None, None).0, 404);
    // revoking stops the id too
    p.ok(p.call("DELETE", &format!("{}/{id}", snaps(org)), Some(&c.rahul), None));
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.priya).0, 404);
}

#[test]
fn a_link_snapshot_is_never_opened_by_its_id() {
    let p = start();
    let c = crew(&p);
    let made = p.ok(p.post(&snaps(&c.w.org), &c.rahul, json!({"title": "Link only", "kind": "report", "content": "secret-ish", "visibility": "link"})));
    let id = made["snapshot"]["id"].as_str().unwrap();
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.priya).0, 404);
    assert_eq!(p.call("GET", &format!("/snapshots/{id}"), None, None).0, 404);
}

#[test]
fn a_project_snapshot_is_pinned_to_its_project_home_by_its_sharer_or_a_manager() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (sam, _) = p.join(&c.w.op, org, "sam@acme.test", "member", &[&c.w.eng]);
    let shared = |title: &str, who: &str| {
        let made = p.ok(p.post(&snaps(org), who, json!({"title": title, "kind": "report", "content": "evidence", "projectId": c.w.project})));
        made["snapshot"]["id"].as_str().unwrap().to_string()
    };
    let pin = |id: &str, who: &str, pinned: bool| p.post(&format!("{}/{id}/pin", snaps(org)), who, json!({"pinned": pinned}));
    let id = shared("Spec review notes", &c.rahul);

    // a fresh snapshot says so explicitly (null, not absent), so a client can tell this portal knows about pins
    let listed = p.ok(p.get(&format!("{}?project={}", snaps(org), c.w.project), &c.priya));
    assert!(listed["snapshots"][0]["pinnedAt"].is_null() && listed["snapshots"][0].get("pinnedAt").is_some());

    // the sharer pins it; every project member then sees the same pin
    let r = p.ok(pin(&id, &c.rahul, true));
    assert_eq!(r["changed"], true);
    assert!(r["snapshot"]["pinnedAt"].as_i64().is_some());
    for who in [&c.priya, &sam] {
        let l = p.ok(p.get(&format!("{}?project={}", snaps(org), c.w.project), who));
        assert!(l["snapshots"][0]["pinnedAt"].as_i64().is_some());
    }
    // pinning again changes nothing
    assert_eq!(p.ok(pin(&id, &c.rahul, true))["changed"], false);

    // a plain project member who did not share it may not touch the pin; an outsider, a stranger and a missing id get 404
    assert_eq!(pin(&id, &sam, false).0, 403);
    assert_eq!(pin(&id, &c.outsider, false).0, 404);
    let (stranger, _) = p.register("stranger3@else.test", "Stranger", None);
    assert_eq!(pin(&id, &stranger, false).0, 404);
    assert_eq!(pin("snap_missing", &c.rahul, true).0, 404);
    // a manager of the project (here a workspace admin) unpins it
    assert_eq!(p.ok(pin(&id, &c.priya, false))["changed"], true);
    assert!(p.ok(p.get(&format!("{}?project={}", snaps(org), c.w.project), &sam))["snapshots"][0]["pinnedAt"].is_null());

    // only project snapshots pin
    let org_wide = p.ok(p.post(&snaps(org), &c.rahul, body("org wide")));
    assert_eq!(pin(org_wide["snapshot"]["id"].as_str().unwrap(), &c.rahul, true).0, 400);

    // "a few": the sixth pin is refused until one comes off; a revoked pin stops counting
    let ids: Vec<String> = (0..5).map(|i| shared(&format!("evidence {i}"), &c.rahul)).collect();
    for i in &ids {
        p.ok(pin(i, &c.rahul, true));
    }
    assert_eq!(pin(&id, &c.rahul, true).0, 409);
    p.ok(p.delete(&format!("{}/{}", snaps(org), ids[0]), &c.rahul));
    p.ok(pin(&id, &c.rahul, true));
    // and revoking a pinned snapshot can't be undone by pinning it
    assert_eq!(pin(&ids[0], &c.rahul, true).0, 404);

    let actions = audit_actions(&p, &c);
    assert_eq!(actions.iter().filter(|a| *a == "snapshot.pin").count(), 7);
    assert_eq!(actions.iter().filter(|a| *a == "snapshot.unpin").count(), 1);
}

#[test]
fn the_list_is_narrowed_by_kind_place_and_author_and_read_a_page_at_a_time() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let share = |who: &str, b: Value| id_of(&p.ok(p.post(&snaps(org), who, b)));
    let note = share(&c.rahul, json!({"title": "a", "kind": "note", "content": "c", "workspaceId": c.w.eng}));
    let task = share(&c.priya, json!({"title": "b", "kind": "report", "content": "c", "projectId": c.w.project}));
    let page = share(&c.rahul, page("c", "c"));
    let ids = |q: &str| -> Vec<String> {
        p.ok(p.get(&format!("{}?{q}", snaps(org)), &c.priya))["snapshots"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect()
    };
    assert_eq!(ids("").len(), 3);
    assert_eq!(ids("kind=page"), [page.clone()]);
    assert_eq!(ids(&format!("project={}", c.w.project)), [task.clone()]);
    assert_eq!(ids(&format!("kind=note&workspace={}", c.w.eng)), [note]);
    assert_eq!(ids("mine=1"), [task]);
    assert_eq!(ids("limit=1").len(), 1);
    assert!(ids("before=1").is_empty());
}

// ---------------------------------------------------------------- organisation pages (D93)

fn page(title: &str, content: &str) -> Value {
    json!({"title": title, "kind": "page", "content": content})
}

fn id_of(v: &Value) -> String {
    v["snapshot"]["id"].as_str().unwrap().to_string()
}

#[test]
fn a_page_is_read_by_the_whole_organisation_and_brought_up_to_date_by_its_author() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let at = |id: &str| format!("{}/{id}", snaps(org));
    let made = p.ok(p.post(&snaps(org), &c.rahul, page("Time off", "Ask your lead.")));
    let id = id_of(&made);
    assert_eq!((&made["snapshot"]["revision"], &made["snapshot"]["visibility"]), (&json!(1), &json!("org")));
    // it stays until it is taken down, unlike anything else that is shared
    assert_eq!(made["snapshot"]["expiresAt"], 253_402_214_400_000_i64);

    // the same page, by its id, says what the author last wrote; who changed it is kept
    let v2 = p.ok(p.put(&at(&id), &c.rahul, json!({"title": "Time off", "content": "Ask your lead a week ahead.", "revision": 1})));
    assert_eq!((&v2["changed"], &v2["snapshot"]["revision"], &v2["snapshot"]["updatedBy"]), (&json!(true), &json!(2), &json!(c.rahul_id)));
    let read = p.ok(p.get(&format!("/snapshots/{id}"), &c.outsider));
    assert_eq!((&read["content"], &read["readOnly"]), (&json!("Ask your lead a week ahead."), &json!(true)));
    // sending the same words again is not a new revision
    assert_eq!(p.ok(p.put(&at(&id), &c.rahul, json!({"title": "Time off", "content": "Ask your lead a week ahead.", "revision": 2})))["changed"], false);

    // a writer who saw an older revision overwrites nothing, and is told which one it is at
    let (st, late) = p.put(&at(&id), &c.w.op, json!({"title": "Time off", "content": "Old words", "revision": 1}));
    assert_eq!((st, &late["error"]["detail"]["revision"]), (409, &json!(2)), "{late}");

    // everyone reads it; only the author or an organisation admin changes it or takes it down
    assert_eq!(p.put(&at(&id), &c.outsider, json!({"title": "Mine", "content": "x", "revision": 2})).0, 403);
    assert_eq!(p.delete(&at(&id), &c.outsider).0, 403);
    assert_eq!(p.put(&at(&id), &c.lena, json!({"title": "Mine", "content": "x", "revision": 2})).0, 403, "a guest shares nothing");
    let (stranger, _) = p.register("stranger4@else.test", "Stranger", None);
    assert_eq!(p.put(&at(&id), &stranger, json!({"title": "Mine", "content": "x", "revision": 2})).0, 404);
    p.ok(p.put(&at(&id), &c.w.op, json!({"title": "Time off", "content": "Two weeks ahead.", "revision": 2})));

    // taken down, it is gone for everyone and cannot be brought back by changing it
    p.ok(p.delete(&at(&id), &c.rahul));
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.outsider).0, 404);
    assert_eq!(p.put(&at(&id), &c.rahul, json!({"title": "Back", "content": "x", "revision": 3})).0, 404);
    let actions = audit_actions(&p, &c);
    assert_eq!(actions.iter().filter(|a| *a == "snapshot.update").count(), 2);
}

#[test]
fn a_page_is_for_an_organisation_or_a_workspace_and_never_a_link_or_a_project() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let with = |extra: Value| {
        let mut b = page("Handbook", "Words");
        b.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        p.post(&snaps(org), &c.rahul, b)
    };
    for bad in [json!({"visibility": "link"}), json!({"projectId": c.w.project}), json!({"expiresInSec": 3600}), json!({"expiresAt": 9_999_999_999_999_i64})] {
        assert_eq!(with(bad.clone()).0, 400, "{bad}");
    }
    // a workspace page stays with the people who can see the workspace, in the list, by id and for changes
    let id = id_of(&p.ok(with(json!({"workspaceId": c.w.eng}))));
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.priya).0, 200);
    assert_eq!(p.get(&format!("/snapshots/{id}"), &c.outsider).0, 404);
    assert_eq!(p.put(&format!("{}/{id}", snaps(org)), &c.outsider, json!({"title": "x", "content": "x", "revision": 1})).0, 404);
}

#[test]
fn nothing_but_a_page_can_be_changed_and_a_page_keeps_every_rule_for_sharing() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let at = |id: &str| format!("{}/{id}", snaps(org));
    // what was shared as a picture of a moment stays that
    let note = id_of(&p.ok(p.post(&snaps(org), &c.rahul, json!({"title": "Then", "kind": "note", "content": "as it was"}))));
    assert_eq!(p.put(&at(&note), &c.rahul, json!({"title": "Now", "content": "changed", "revision": 1})).0, 404);
    assert_eq!(p.ok(p.get(&format!("/snapshots/{note}"), &c.rahul))["content"], "as it was");

    let id = id_of(&p.ok(p.post(&snaps(org), &c.rahul, page("Setup", "Words"))));
    let leak = "Here is my key sk-proj-AbCd1234EfGh5678IjKl9012 ok";
    let (st, v) = p.put(&at(&id), &c.rahul, json!({"title": "Setup", "content": leak, "revision": 1}));
    assert_eq!((st, &v["error"]["detail"]["code"]), (400, &json!("secrets_detected")), "{v}");
    let r = p.ok(p.put(&at(&id), &c.rahul, json!({"title": "Setup", "content": leak, "revision": 1, "redact": true})));
    assert_eq!(r["redactions"], 1);
    assert!(!p.ok(p.get(&format!("/snapshots/{id}"), &c.rahul))["content"].as_str().unwrap().contains("sk-proj"));
    assert_eq!(p.put(&at(&id), &c.rahul, json!({"title": "Setup", "content": "  ", "revision": 2})).0, 400);
    assert_eq!(p.put(&at(&id), &c.rahul, json!({"title": "Setup", "content": "x".repeat(512 * 1024 + 1), "revision": 2})).0, 400);
    assert_eq!(p.put(&at(&id), &c.rahul, json!({"title": "Setup", "content": "x", "revision": 2, "visibility": "link"})).0, 400, "where it is shared never changes here");

    // the organisation's own ceiling still ends it
    p.ok(p.put(&format!("/orgs/{org}/policies/data"), &c.w.op, json!({"maxSnapshotRetentionDays": 4})));
    p.ok(p.post(&format!("/orgs/{org}/policies/data/publish"), &c.w.op, json!({})));
    let short = p.ok(p.post(&snaps(org), &c.rahul, page("Short", "Words")));
    let (from, to) = (short["snapshot"]["createdAt"].as_i64().unwrap(), short["snapshot"]["expiresAt"].as_i64().unwrap());
    assert_eq!(to - from, 4 * 24 * 3600 * 1000);
}

#[test]
fn a_link_ends_with_the_project_or_workspace_it_was_shared_from() {
    let p = start();
    let c = crew(&p);
    let (org, eng) = (&c.w.org, &c.w.eng);
    let share = |title: &str, project: Option<&str>, ws: Option<&str>| {
        let b = json!({"title": title, "kind": "report", "content": "Numbers", "visibility": "link", "projectId": project, "workspaceId": ws});
        token_of(&p.ok(p.post(&snaps(org), &c.w.op, b)))
    };
    let other = p.ok(p.post(&format!("/workspaces/{eng}/projects"), &c.w.op, json!({"name": "Billing"})))["project"]["id"].as_str().unwrap().to_string();
    let (of_project, of_other) = (share("One", Some(&c.w.project), None), share("Two", Some(&other), None));
    let (of_ws, of_support, of_org) = (share("Three", None, Some(eng)), share("Four", None, Some(&c.w.support)), share("Five", None, None));
    let opens = |t: &str| p.call("GET", &format!("/snapshots/{t}"), None, None).0;
    assert_eq!([&of_project, &of_other, &of_ws, &of_support, &of_org].map(|t| opens(t)), [200; 5]);

    p.ok(p.delete(&format!("/projects/{}", c.w.project), &c.w.op));
    assert_eq!([&of_project, &of_other, &of_ws, &of_support, &of_org].map(|t| opens(t)), [404, 200, 200, 200, 200]);
    p.ok(p.delete(&format!("/workspaces/{eng}"), &c.w.op));
    assert_eq!([&of_project, &of_other, &of_ws, &of_support, &of_org].map(|t| opens(t)), [404, 404, 404, 200, 200]);

    // they are ended for good, not only unreachable
    let state = p.portal.as_ref().unwrap().state().clone();
    let id = org.clone();
    let rows = p.rt.block_on(state.store.read(move |tx| tx.snapshots_for_org(&id))).unwrap();
    let mut ended: Vec<&str> = rows.iter().filter(|(s, _)| s.revoked_at.is_some()).map(|(s, _)| s.title.as_str()).collect();
    ended.sort();
    assert_eq!(ended, ["One", "Three", "Two"]);
}

/// A project import shares all its files at one moment. Reading the list a page at a time still comes past every one of them.
#[test]
fn pages_of_the_list_leave_out_nothing_shared_at_the_same_moment() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    for i in 0..7 {
        p.ok(p.post(&snaps(org), &c.rahul, json!({"title": format!("File {i}"), "kind": "note", "content": "é".repeat(i + 1)})));
    }
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(5)).unwrap();
    db.execute("UPDATE snapshots SET created_at = 1000 WHERE title IN ('File 1', 'File 2', 'File 3', 'File 4')", []).unwrap();
    let mut read = Vec::new();
    let mut before = String::new();
    loop {
        let page = p.ok(p.get(&format!("{}?limit=2{before}", snaps(org)), &c.priya))["snapshots"].as_array().unwrap().clone();
        let Some(last) = page.last() else { break };
        before = format!("&before={}", last["createdAt"]);
        read.extend(page.iter().map(|s| (s["title"].as_str().unwrap().to_string(), s["bytes"].as_u64().unwrap())));
    }
    read.sort();
    assert_eq!(read, (0..7).map(|i| (format!("File {i}"), 2 * (i + 1))).collect::<Vec<_>>());
}
