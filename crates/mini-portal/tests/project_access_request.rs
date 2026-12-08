//! Removed from a project (docs/PORTAL_API.md § Project access requests): the removed teammate asks to be let back in
//! or puts the notice away, and the project's managers decide. Nobody else learns the project exists.

mod common;
use common::*;
use serde_json::{json, Value};

/// The crew, plus on the Mini 1.4 project: Mia its manager and Dana a direct member, both in no workspace. Mia then
/// removes Dana from the project.
struct Team {
    c: Crew,
    mia: String,
    dana: String,
    dana_id: String,
}

fn removed(p: &TestPortal) -> Team {
    let c = crew(p);
    let org = c.w.org.clone();
    let (mia, mia_id) = p.join(&c.w.op, &org, "mia@acme.test", "member", &[]);
    let (dana, dana_id) = p.join(&c.w.op, &org, "dana@acme.test", "member", &[]);
    p.ok(p.put(&members(&c.w.project), &c.w.op, json!({"members": [
        {"userId": mia_id, "role": "manager"}, {"userId": dana_id, "role": "member"},
    ]})));
    p.ok(p.delete(&format!("{}/{}", members(&c.w.project), dana_id), &mia));
    Team { c, mia, dana, dana_id }
}

fn members(project: &str) -> String {
    format!("/projects/{project}/members")
}

fn requests(t: &Team) -> String {
    format!("/projects/{}/access-requests", t.c.w.project)
}

fn notices(p: &TestPortal, who: &str) -> Value {
    p.ok(p.get("/me/access-notices", who))["notices"].clone()
}

#[test]
fn a_removed_member_asks_again_and_a_manager_lets_them_back_in() {
    let p = start();
    let t = removed(&p);
    let first = p.ok(p.post(&requests(&t), &t.dana, json!({})));
    let id = first["request"]["id"].as_str().unwrap().to_string();
    assert_eq!(first["request"]["status"], "pending");
    // asking again answers with the same request
    assert_eq!(p.ok(p.post(&requests(&t), &t.dana, json!({})))["request"]["id"], id.as_str());
    // the notice now carries the pending request
    assert_eq!(notices(&p, &t.dana)[0]["request"]["id"], id.as_str());
    // her own list names the project as the notice did
    let mine = p.ok(p.get(&format!("/orgs/{}/project-access-requests", t.c.w.org), &t.dana));
    assert_eq!(mine["mine"][0]["projectName"], "Mini 1.4");
    assert_eq!(mine["toDecide"], json!([]));

    // the manager sees who asks
    let pending = p.ok(p.get(&requests(&t), &t.mia));
    assert_eq!(pending["requests"][0]["requester"]["userId"], t.dana_id.as_str());
    let todo = p.ok(p.get(&format!("/orgs/{}/project-access-requests", t.c.w.org), &t.mia));
    assert_eq!(todo["toDecide"][0]["id"], id.as_str());

    let done = p.ok(p.post(&format!("{}/{id}/decision", requests(&t)), &t.mia, json!({"decision": "approve"})));
    assert_eq!(done["request"]["status"], "approved");
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.dana).0, 200);
    assert_eq!(notices(&p, &t.dana), json!([]), "let back in: nothing to explain");
    // deciding twice is a conflict
    assert_eq!(p.post(&format!("{}/{id}/decision", requests(&t)), &t.mia, json!({"decision": "deny"})).0, 409);
}

#[test]
fn a_denied_or_withdrawn_request_leaves_them_out() {
    let p = start();
    let t = removed(&p);
    let id = p.ok(p.post(&requests(&t), &t.dana, json!({})))["request"]["id"].as_str().unwrap().to_string();
    // only the requester may withdraw; anyone else gets 404
    assert_eq!(p.post(&format!("{}/{id}/withdraw", requests(&t)), &t.mia, json!({})).0, 404);
    p.ok(p.post(&format!("{}/{id}/withdraw", requests(&t)), &t.dana, json!({})));
    assert_eq!(p.ok(p.get(&requests(&t), &t.mia))["requests"], json!([]));

    let id = p.ok(p.post(&requests(&t), &t.dana, json!({})))["request"]["id"].as_str().unwrap().to_string();
    let bad = p.post(&format!("{}/{id}/decision", requests(&t)), &t.mia, json!({"decision": "maybe"}));
    assert_eq!(bad.0, 400);
    p.ok(p.post(&format!("{}/{id}/decision", requests(&t)), &t.mia, json!({"decision": "deny"})));
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.dana).0, 404);
    assert_eq!(p.post(&format!("{}/{id}/withdraw", requests(&t)), &t.dana, json!({})).0, 409);
}

#[test]
fn only_someone_removed_from_the_project_may_ask_and_others_learn_nothing() {
    let p = start();
    let t = removed(&p);
    // an org member who was never in the project gets the same 404 as an unknown project
    let never = p.post(&requests(&t), &t.c.rahul, json!({}));
    let unknown = p.post("/projects/nope/access-requests", &t.c.rahul, json!({}));
    assert_eq!((never.0, unknown.0), (404, 404));
    assert_eq!(never.1["error"]["message"], unknown.1["error"]["message"]);
    // someone who was never removed has nothing to ask for, even if they can open it
    assert_eq!(p.post(&requests(&t), &t.mia, json!({})).0, 404);
    // the pending list is for managers only, and names no approvers to the requester
    p.ok(p.post(&requests(&t), &t.dana, json!({})));
    assert_eq!(p.get(&requests(&t), &t.dana).0, 404);
    let mine = p.ok(p.get(&format!("/orgs/{}/project-access-requests", t.c.w.org), &t.dana)).to_string();
    assert!(!mine.contains("mia@acme.test"), "the requester's list names who would decide: {mine}");
}

#[test]
fn dismissing_a_notice_is_per_person_and_lasts() {
    let p = start();
    let t = removed(&p);
    let n = notices(&p, &t.dana);
    assert_eq!(n[0]["removedBy"]["name"].is_string(), true, "the notice names who removed her");
    let id = n[0]["id"].as_str().unwrap().to_string();
    // nobody else can put her notice away
    assert_eq!(p.post(&format!("/me/access-notices/{id}/dismiss"), &t.mia, json!({})).0, 404);
    assert_eq!(notices(&p, &t.dana).as_array().unwrap().len(), 1);

    p.ok(p.post(&format!("/me/access-notices/{id}/dismiss"), &t.dana, json!({})));
    assert_eq!(notices(&p, &t.dana), json!([]), "gone from her list on every later read");
    // dismissing again is harmless; the project still answers with the explanation
    assert_eq!(p.post(&format!("/me/access-notices/{id}/dismiss"), &t.dana, json!({})).0 / 100, 2);
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.dana).1["error"]["detail"]["code"], "access_removed");
}
