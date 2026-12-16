//! P46-WS1: the workshop's review gate on project listings, held by the portal. A reject needs a reason, an approve
//! names every new or widened capability, a project member can read (not decide) the project's pending listings, and
//! an org can have its maintainers' own project publishes reviewed by someone else. Org-scope listings are unchanged.

mod common;
use common::*;
use serde_json::{json, Value};

fn app(id: &str, version: &str, caps: Value) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Gate app", "version": version,
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": caps,
    });
    mini_portal::scan::build_package(&[
        ("manifest.json", &serde_json::to_vec(&manifest).unwrap()),
        ("ui/index.html", b"<html></html>"),
    ])
    .unwrap()
}

fn kv() -> Value {
    json!({"id": "storage.kv", "reason": "state"})
}
fn fetch(hosts: &[&str]) -> Value {
    json!({"id": "net.fetch", "reason": "sync", "hosts": hosts})
}
fn files(mode: &str) -> Value {
    json!({"id": "host.fs", "reason": "notes", "roots": ["${workspace}"], "mode": mode})
}

struct Team {
    w: World,
    sara: String, // project manager: decides project listings
    vinny: String, // developer in Engineering: publishes, needs review
    rahul: String, // project member: reads, does not decide
    olga: String, // org member in another workspace: not in the project
}

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let (sara, sara_id) = p.join(&w.op, &w.org, "sara@acme.test", "member", &[&w.eng]);
    let (vinny, _) = p.join(&w.op, &w.org, "vinny@acme.test", "developer", &[&w.eng]);
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (olga, _) = p.join(&w.op, &w.org, "olga@acme.test", "member", &[&w.support]);
    let members = format!("/projects/{}/members", w.project);
    p.ok(p.post(&members, &w.op, json!({"userId": sara_id, "role": "manager"})));
    p.ok(p.post(&members, &w.op, json!({"userId": rahul_id, "role": "member"})));
    Team { w, sara, vinny, rahul, olga }
}

/// Publishes into the team's project and answers the listing id and status.
fn publish(p: &TestPortal, t: &Team, who: &str, pkg: &[u8]) -> (String, String) {
    let r = p.ok(p.upload(who, pkg, &[("scopeKind", "project"), ("scopeId", &t.w.project)]));
    (r["listing"]["id"].as_str().unwrap().to_string(), r["listing"]["status"].as_str().unwrap().to_string())
}

fn decide(p: &TestPortal, who: &str, listing: &str, body: Value) -> (u16, Value) {
    p.post(&format!("/listings/{listing}/decide"), who, body)
}

fn audit_detail(p: &TestPortal, t: &Team, action: &str, listing: &str) -> Value {
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action={action}&limit=200", t.w.org), &t.w.op));
    let row = a["audit"].as_array().unwrap().iter().find(|r| r["targetId"] == listing);
    row.unwrap_or_else(|| panic!("no {action} row for {listing}: {a}"))["detail"].clone()
}

fn missing(r: &(u16, Value)) -> Value {
    let e = &r.1["error"];
    if e.is_object() { e["detail"]["missing"].clone() } else { r.1["detail"]["missing"].clone() }
}

#[test]
fn project_reject_needs_a_reason() {
    let p = start();
    let t = team(&p);
    let (l, status) = publish(&p, &t, &t.vinny, &app("dev.gate.reject", "1.0.0", json!([kv()])));
    assert_eq!(status, "pending");
    assert_eq!(decide(&p, &t.sara, &l, json!({"decision": "reject"})).0, 400);
    assert_eq!(decide(&p, &t.sara, &l, json!({"decision": "reject", "note": "   "})).0, 400);
    let d = p.ok(decide(&p, &t.sara, &l, json!({"decision": "reject", "note": "Ask for fewer hosts."})));
    assert_eq!((d["listing"]["status"].as_str(), d["listing"]["note"].as_str()), (Some("rejected"), Some("Ask for fewer hosts.")));
}

#[test]
fn project_approve_names_every_new_capability_and_records_the_list() {
    let p = start();
    let t = team(&p);
    let (l, _) = publish(&p, &t, &t.vinny, &app("dev.gate.ack", "1.0.0", json!([kv(), fetch(&["a.example"])])));

    // nothing approved before: every capability is new
    let r = decide(&p, &t.sara, &l, json!({"decision": "approve"}));
    assert_eq!(r.0, 400, "{}", r.1);
    assert_eq!(missing(&r), json!(["net.fetch", "storage.kv"]), "{}", r.1);
    assert!(r.1.to_string().contains("net.fetch, storage.kv"), "{}", r.1);
    let r = decide(&p, &t.sara, &l, json!({"decision": "approve", "acknowledged": ["storage.kv"]}));
    assert_eq!((r.0, missing(&r)), (400, json!(["net.fetch"])), "{}", r.1);
    assert_eq!(p.ok(p.get(&format!("/listings/pending?scope=project&project={}", t.w.project), &t.sara))["listings"][0]["id"], l.as_str());

    let d = p.ok(decide(&p, &t.sara, &l, json!({"decision": "approve", "acknowledged": ["storage.kv", "net.fetch", "storage.kv"]})));
    assert_eq!(d["listing"]["status"], "approved");
    let detail = audit_detail(&p, &t, "listing.approve", &l);
    assert_eq!(detail["acknowledged"], json!(["storage.kv", "net.fetch"]), "{detail}");
    assert_eq!(detail["against"], Value::Null, "{detail}");
}

#[test]
fn widened_hosts_and_mode_need_acknowledgement_narrowing_does_not() {
    let p = start();
    let t = team(&p);
    let id = "dev.gate.widen";
    let (l1, _) = publish(&p, &t, &t.vinny, &app(id, "1.0.0", json!([kv(), fetch(&["a.example"]), files("r")])));
    p.ok(decide(&p, &t.sara, &l1, json!({"decision": "approve", "acknowledged": ["storage.kv", "net.fetch", "host.fs"]})));

    // same capabilities, hosts in another order: nothing to acknowledge
    let (l2, _) = publish(&p, &t, &t.vinny, &app(id, "1.1.0", json!([files("r"), fetch(&["a.example"]), kv()])));
    p.ok(decide(&p, &t.sara, &l2, json!({"decision": "approve"})));

    // one more host widens net.fetch
    let (l3, _) = publish(&p, &t, &t.vinny, &app(id, "1.2.0", json!([kv(), fetch(&["a.example", "b.example"]), files("r")])));
    let r = decide(&p, &t.sara, &l3, json!({"decision": "approve", "acknowledged": ["storage.kv"]}));
    assert_eq!((r.0, missing(&r)), (400, json!(["net.fetch"])), "{}", r.1);
    p.ok(decide(&p, &t.sara, &l3, json!({"decision": "approve", "acknowledged": ["net.fetch"]})));
    assert_eq!(audit_detail(&p, &t, "listing.approve", &l3)["against"], "1.1.0");

    // read to read-write widens host.fs
    let (l4, _) = publish(&p, &t, &t.vinny, &app(id, "1.3.0", json!([kv(), fetch(&["a.example", "b.example"]), files("rw")])));
    let r = decide(&p, &t.sara, &l4, json!({"decision": "approve"}));
    assert_eq!((r.0, missing(&r)), (400, json!(["host.fs"])), "{}", r.1);
    p.ok(decide(&p, &t.sara, &l4, json!({"decision": "approve", "acknowledged": ["host.fs"]})));

    // fewer hosts, back to read only and a capability dropped: nothing new, nothing to acknowledge
    let (l5, _) = publish(&p, &t, &t.vinny, &app(id, "1.4.0", json!([fetch(&["b.example"]), files("r")])));
    p.ok(decide(&p, &t.sara, &l5, json!({"decision": "approve"})));

    // and storage.kv coming back is new again against 1.4.0
    let (l6, _) = publish(&p, &t, &t.vinny, &app(id, "1.5.0", json!([fetch(&["b.example"]), files("r"), kv()])));
    let r = decide(&p, &t.sara, &l6, json!({"decision": "approve"}));
    assert_eq!((r.0, missing(&r)), (400, json!(["storage.kv"])), "{}", r.1);
}

#[test]
fn org_scope_listings_are_unchanged() {
    let p = start();
    let t = team(&p);
    let up = |id: &str| {
        let r = p.ok(p.upload(&t.rahul, &app(id, "1.0.0", json!([kv(), fetch(&["a.example"])])), &[("scopeKind", "org"), ("scopeId", &t.w.org)]));
        assert_eq!(r["listing"]["status"], "pending");
        r["listing"]["id"].as_str().unwrap().to_string()
    };
    let a = up("dev.gate.org1");
    let b = up("dev.gate.org2");
    assert_eq!(p.ok(decide(&p, &t.w.op, &a, json!({"decision": "approve"})))["listing"]["status"], "approved");
    assert_eq!(p.ok(decide(&p, &t.w.op, &b, json!({"decision": "reject"})))["listing"]["status"], "rejected");
    assert_eq!(audit_detail(&p, &t, "listing.approve", &a).get("acknowledged"), None);
}

#[test]
fn project_members_read_pending_listings_but_do_not_decide() {
    let p = start();
    let t = team(&p);
    let (l, _) = publish(&p, &t, &t.vinny, &app("dev.gate.read", "1.0.0", json!([kv()])));
    // an org-scope pending listing stays out of the project's list
    p.ok(p.upload(&t.rahul, &app("dev.gate.orgonly", "1.0.0", json!([kv()])), &[("scopeKind", "org"), ("scopeId", &t.w.org)]));

    let q = format!("/listings/pending?scope=project&project={}", t.w.project);
    let seen = p.ok(p.get(&q, &t.rahul));
    let ids: Vec<&str> = seen["listings"].as_array().unwrap().iter().map(|l| l["id"].as_str().unwrap()).collect();
    assert_eq!(ids, vec![l.as_str()], "{seen}");
    assert_eq!(seen["listings"][0]["requestedBy"]["email"], "vinny@acme.test");
    assert_eq!(p.ok(p.get(&format!("{q}&org={}", t.w.org), &t.rahul))["listings"].as_array().unwrap().len(), 1);
    assert_eq!(p.ok(p.get(&format!("/listings/pending?project={}", t.w.project), &t.rahul))["listings"].as_array().unwrap().len(), 1);
    // the plain queue still shows only what the caller can decide
    assert!(p.ok(p.get(&format!("/listings/pending?org={}&scope=project", t.w.org), &t.rahul))["listings"].as_array().unwrap().is_empty());
    // a member may download the draft to try it, not decide it
    assert_eq!(p.call("GET", "/packages/dev.gate.read/versions/1.0.0/download", Some(&t.rahul), None).0, 200);
    assert_eq!(decide(&p, &t.rahul, &l, json!({"decision": "approve", "acknowledged": ["storage.kv"]})).0, 403);
    assert_eq!(decide(&p, &t.rahul, &l, json!({"decision": "reject", "note": "no"})).0, 403);

    // someone outside the project reads nothing and downloads nothing
    let r = p.get(&q, &t.olga);
    assert!(matches!(r.0, 403 | 404), "{}", r.1);
    assert_eq!(p.call("GET", "/packages/dev.gate.read/versions/1.0.0/download", Some(&t.olga), None).0, 404);
    assert_eq!(p.get(&format!("/listings/pending?scope=org&project={}", t.w.project), &t.rahul).0, 400);
}

#[test]
fn review_own_publish_policy_holds_a_maintainers_publish_for_someone_else() {
    let p = start();
    let t = team(&p);
    // without the policy a manager's own publish is listed at once
    assert_eq!(publish(&p, &t, &t.sara, &app("dev.gate.own0", "1.0.0", json!([kv()]))).1, "approved");

    let pol = format!("/orgs/{}/policies/publishing", t.w.org);
    assert_eq!(p.put(&pol, &t.w.op, json!({"reviewOwnPublish": "yes"})).0, 400);
    p.ok(p.put(&pol, &t.w.op, json!({"reviewOwnPublish": true})));
    p.ok(p.post(&format!("{pol}/publish"), &t.w.op, json!({})));

    let (l, status) = publish(&p, &t, &t.sara, &app("dev.gate.own", "1.0.0", json!([kv()])));
    assert_eq!(status, "pending");
    let r = decide(&p, &t.sara, &l, json!({"decision": "approve", "acknowledged": ["storage.kv"]}));
    assert_eq!(r.0, 403, "{}", r.1);
    assert_eq!(decide(&p, &t.sara, &l, json!({"decision": "reject", "note": "mine"})).0, 403);
    assert_eq!(p.ok(decide(&p, &t.w.op, &l, json!({"decision": "approve", "acknowledged": ["storage.kv"]})))["listing"]["status"], "approved");

    // org-scope publishes by an admin are still listed at once
    let r = p.ok(p.upload(&t.w.op, &app("dev.gate.ownorg", "1.0.0", json!([kv()])), &[("scopeKind", "org"), ("scopeId", &t.w.org)]));
    assert_eq!(r["listing"]["status"], "approved");
}
