//! An admin's "Allow for this task" on an agent request (TRUST-SPEC.md 5.11, plan row 12): the Portal keeps what a yes covers
//! (`allowedFor`: `once` or `task`) and takes a yes for the task only where the card the person's Mac built offers one. An
//! admin never makes a lasting line (T7): an older client's `allow_always` covers the one request.

use crate::common;
use common::*;
use serde_json::{json, Value};

/// A card as the Mac builds it (`detail.card`), with the offers given.
fn card(offers: &[&str], flags: &[&str], blocked: Option<&str>) -> Value {
    let offers: Vec<Value> = offers
        .iter()
        .map(|id| match *id {
            "task" => json!({ "id": "task", "decision": "allow_task_where", "label": "Allow for this task, ops@acme.test only", "bound": "ops@acme.test" }),
            "once" => json!({ "id": "once", "decision": "allow_once", "label": "Allow once", "primary": true }),
            other => json!({ "id": other, "decision": other, "label": other }),
        })
        .collect();
    let mut c = json!({ "v": 1, "kind": "send", "risk": "medium", "title": "Send a message to ops@acme.test", "offers": offers, "flags": flags });
    if let Some(b) = blocked {
        c["blocked"] = json!(b);
    }
    c
}

fn raise(p: &TestPortal, c: &Crew, card: Value) -> String {
    let r = p.ok(p.post(&format!("/orgs/{}/agent-requests", c.w.org), &c.rahul, json!({ "summary": "Send the report", "risk": "medium", "detail": { "card": card } })));
    assert_eq!(r["request"].get("allowedFor"), None, "{r}");
    r["request"]["id"].as_str().unwrap().to_string()
}

#[test]
fn an_admin_allows_for_the_task_only_where_the_card_offers_it() {
    let p = start();
    let c = crew(&p);

    // The card offers "Allow for this task, … only": the Portal keeps the task yes, and the requester reads it.
    let id = raise(&p, &c, card(&["deny", "once", "task"], &[], None));
    let d = p.ok(p.post(&format!("/agent-requests/{id}/decide"), &c.w.op, json!({ "decision": "allow_task" })));
    assert_eq!((d["request"]["status"].as_str(), d["request"]["allowedFor"].as_str()), (Some("allowed"), Some("task")), "{d}");
    let read = p.ok(p.get(&format!("/agent-requests/{id}"), &c.rahul));
    assert_eq!(read["request"]["allowedFor"], "task", "{read}");
    let list = p.ok(p.get(&format!("/orgs/{}/agent-requests", c.w.org), &c.w.op));
    assert!(list["requests"].as_array().unwrap().iter().any(|r| r["id"] == id.as_str() && r["allowedFor"] == "task"), "{list}");

    // No task offer, a flagged card, a blocked card, or no card at all (an older Mac): refused, and nothing is decided.
    for card in [Some(card(&["deny", "once"], &[], None)), Some(card(&["deny", "once", "task"], &["stained"], None)), Some(card(&["deny"], &[], Some("No amount"))), None] {
        let detail = card.map_or(json!({}), |c| json!({ "card": c }));
        let r = p.ok(p.post(&format!("/orgs/{}/agent-requests", c.w.org), &c.rahul, json!({ "summary": "Send", "detail": detail })));
        let id = r["request"]["id"].as_str().unwrap().to_string();
        let (st, e) = p.post(&format!("/agent-requests/{id}/decide"), &c.w.op, json!({ "decision": "allow_task" }));
        assert_eq!((st, e["error"]["detail"]["reason"].as_str()), (400, Some("task_not_offered")), "{e}");
        assert_eq!(p.ok(p.get(&format!("/agent-requests/{id}"), &c.rahul))["request"]["status"], "pending");
        // Allow once still works there.
        let d = p.ok(p.post(&format!("/agent-requests/{id}/decide"), &c.w.op, json!({ "decision": "allow" })));
        assert_eq!((d["request"]["status"].as_str(), d["request"]["allowedFor"].as_str()), (Some("allowed"), Some("once")), "{d}");
    }
}

#[test]
fn allow_once_always_and_deny_keep_their_meaning() {
    let p = start();
    let c = crew(&p);
    // An older client's Always covers this one request: an admin never makes a lasting line (T7).
    let id = raise(&p, &c, card(&["deny", "once", "task"], &[], None));
    let d = p.ok(p.post(&format!("/agent-requests/{id}/decide"), &c.w.op, json!({ "decision": "allow_always" })));
    assert_eq!((d["request"]["status"].as_str(), d["request"]["allowedFor"].as_str()), (Some("allowed"), Some("once")), "{d}");
    let id = raise(&p, &c, card(&["deny", "once", "task"], &[], None));
    let d = p.ok(p.post(&format!("/agent-requests/{id}/decide"), &c.w.op, json!({ "decision": "deny", "note": "Not this week" })));
    assert_eq!(d["request"]["status"], "denied");
    assert_eq!(d["request"].get("allowedFor"), None, "{d}");
    // The audit row says what the yes covered.
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", c.w.org), &c.w.op));
    assert!(audit["audit"].as_array().unwrap().iter().any(|a| a["action"] == "agent_request.decide" && a["detail"]["allowedFor"] == "once"), "{audit}");
}

#[test]
fn a_request_to_the_admins_is_not_read_by_who_asked_once_they_left() {
    let p = start();
    let w = world(&p);
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[]);
    let asked = p.ok(p.post(&format!("/orgs/{}/agent-requests", w.org), &rahul, json!({"summary": "Push to main"})));
    let path = format!("/agent-requests/{}", asked["request"]["id"].as_str().unwrap());
    p.ok(p.get(&path, &rahul));
    p.ok(p.delete(&format!("/orgs/{}/members/{rahul_id}", w.org), &w.op));
    p.ok(p.post(&format!("{path}/decide"), &w.op, json!({"decision": "deny", "note": "For the admins"})));
    assert_eq!(p.get(&path, &p.login("rahul@acme.test")).0, 404);
}
