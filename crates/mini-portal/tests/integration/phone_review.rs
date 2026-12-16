//! Phone review (Prompt 36): the page is served with a strict policy, and a decision made on a request that changed
//! after it was opened is refused so a phone that was offline never decides on something it has not read.

use crate::common;
use common::{crew, start};
use serde_json::json;

fn high_risk_task(p: &common::TestPortal, c: &common::Crew) -> String {
    let t = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "Ship the importer", "notes": "Plan and evidence", "risk": "high"})));
    t["task"]["id"].as_str().unwrap().to_string()
}

#[test]
fn review_page_is_served_without_sign_in_and_with_a_strict_policy() {
    let p = start();
    let root = p.base.trim_end_matches("/portal/v1").to_string();
    for (path, kind) in [("/review", "text/html"), ("/review/", "text/html"), ("/review/app.js", "text/javascript"), ("/review/app.css", "text/css")] {
        let res = p.agent.get(&format!("{root}{path}")).call().expect("request");
        assert_eq!(res.status().as_u16(), 200, "{path}");
        let h = |n: &str| res.headers().get(n).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        assert!(h("content-type").starts_with(kind), "{path}: {}", h("content-type"));
        assert_eq!(h("cache-control"), "no-store", "{path}");
        assert!(h("content-security-policy").contains("script-src 'self'") && !h("content-security-policy").contains("unsafe-inline"), "{path}");
        assert_eq!(h("referrer-policy"), "no-referrer");
        assert_eq!(h("x-frame-options"), "DENY");
    }
}

#[test]
fn a_decision_on_a_request_that_changed_is_refused_and_a_current_one_goes_through() {
    let p = start();
    let c = crew(&p);
    let id = high_risk_task(&p, &c);
    let opened = p.ok(p.get(&format!("/tasks/{id}"), &c.priya))["task"]["updatedAt"].as_i64().unwrap();

    // The author edits it while the reviewer's phone is offline.
    std::thread::sleep(std::time::Duration::from_millis(5));
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"notes": "Plan, changed"})));

    let stale = p.post(&format!("/tasks/{id}/approve"), &c.priya, json!({"expectedUpdatedAt": opened, "note": "ok"}));
    assert_eq!(stale.0, 409, "{}", stale.1);
    let after = p.ok(p.get(&format!("/tasks/{id}"), &c.priya));
    assert_eq!(after["task"]["approvalStatus"], "pending", "a refused decision changes nothing");

    // Read again, then decide on what is now current.
    let current = after["task"]["updatedAt"].as_i64().unwrap();
    let done = p.ok(p.post(&format!("/tasks/{id}/reject"), &c.priya, json!({"expectedUpdatedAt": current, "note": "Needs a rollback plan"})));
    assert_eq!(done["task"]["approvalStatus"], "rejected");
}

#[test]
fn a_decision_without_a_seen_version_still_works_and_a_non_approver_is_refused() {
    let p = start();
    let c = crew(&p);
    let id = high_risk_task(&p, &c);
    // Not an approver: 403 whether or not a version is named, and the request stays pending.
    assert_eq!(p.post(&format!("/tasks/{id}/approve"), &c.rahul, json!({})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/reject"), &c.rahul, json!({"expectedUpdatedAt": 1})).0, 403);
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}"), &c.priya))["task"]["approvalStatus"], "pending");
    // Existing clients (no expectedUpdatedAt) are unaffected.
    assert_eq!(p.ok(p.post(&format!("/tasks/{id}/approve"), &c.priya, json!({})))["task"]["approvalStatus"], "approved");
    // A comment from a project writer is still allowed after the decision.
    let c1 = p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "Thanks"})));
    assert_eq!(c1["comment"]["body"], "Thanks");
}
