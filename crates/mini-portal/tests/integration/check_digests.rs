//! Prompt 34: a recurring project check publishes each period's digest to the project once, never out of Mini, only while
//! its owner can still write there, and the owner can see who opened it.

use crate::common;
use common::*;
use serde_json::json;

fn digest(period: &str) -> serde_json::Value {
    json!({"checkKey": "overdue-tests-stale-reviews:owner", "period": period, "title": "Weekly digest", "body": "## Overdue test tasks\n- Run the suite", "health": "at_risk"})
}

#[test]
fn a_period_is_published_once_whatever_wakes_it() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/check-digests", c.w.project);
    let first = p.ok(p.post(&path, &c.rahul, digest("2026-W47")));
    assert_eq!(first["created"], true);
    let id = first["update"]["id"].as_str().unwrap().to_string();
    // A duplicate wake, a retry after a lost answer, or the owner's other device: same period, the same update.
    for _ in 0..3 {
        let again = p.ok(p.post(&path, &c.rahul, digest("2026-W47")));
        assert_eq!(again["created"], false);
        assert_eq!(again["update"]["id"], id);
    }
    let next = p.ok(p.post(&path, &c.rahul, digest("2026-W48")));
    assert_eq!(next["created"], true);
    let updates = p.ok(p.get(&format!("/projects/{}/updates", c.w.project), &c.rahul))["updates"].clone();
    assert_eq!(updates.as_array().unwrap().len(), 2, "one update per period: {updates}");
    // Publishing a digest does not change the project's own health.
    assert!(p.ok(p.get(&format!("/projects/{}", c.w.project), &c.rahul))["project"]["health"].is_null());
}

#[test]
fn a_digest_never_sets_the_projects_health_or_latest_check_in() {
    let p = start();
    let c = crew(&p);
    let summary = |p: &TestPortal| p.ok(p.get(&format!("/projects/{}/summary", c.w.project), &c.rahul))["summary"].clone();
    assert_eq!(p.post(&format!("/projects/{}/updates", c.w.project), &c.rahul, json!({"health": "off_track", "body": "We are stuck", "syncProjectHealth": false})).0, 201);
    let mut all_clear = digest("2026-W47");
    all_clear["health"] = json!("on_track");
    p.ok(p.post(&format!("/projects/{}/check-digests", c.w.project), &c.rahul, all_clear));
    let s = summary(&p);
    assert_eq!(s["effectiveHealth"], "off_track", "{s}");
    assert_eq!(s["latestUpdate"]["body"], "We are stuck");
}

/// However many digests came since, what somebody last wrote themselves is still the project's latest check-in.
#[test]
fn a_check_in_is_found_behind_a_year_of_digests() {
    let p = start();
    let c = crew(&p);
    assert_eq!(p.post(&format!("/projects/{}/updates", c.w.project), &c.rahul, json!({"health": "at_risk", "body": "Waiting for parts", "syncProjectHealth": false})).0, 201);
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(5)).unwrap();
    db.execute("UPDATE project_updates SET created_at = created_at - 400 * 86400000", []).unwrap();
    for week in 0..52 {
        p.ok(p.post(&format!("/projects/{}/check-digests", c.w.project), &c.rahul, digest(&format!("w{week}"))));
    }
    let one = p.ok(p.get(&format!("/projects/{}/summary", c.w.project), &c.rahul))["summary"].clone();
    let all = p.ok(p.get(&format!("/workspaces/{}/projects/summary", c.w.eng), &c.rahul))["projects"].clone();
    let listed = all.as_array().unwrap().iter().find(|x| x["project"]["id"] == json!(c.w.project)).unwrap();
    for s in [&one, listed] {
        assert_eq!((&s["effectiveHealth"], &s["latestUpdate"]["body"]), (&json!("at_risk"), &json!("Waiting for parts")), "{s}");
    }
}

#[test]
fn the_audience_is_everyone_who_can_open_the_project() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/check-digests/audience", c.w.project);
    let readers = p.ok(p.get(&path, &c.rahul))["readers"].clone();
    let names: Vec<&str> = readers.as_array().unwrap().iter().filter_map(|r| r["name"].as_str()).collect();
    // Workspace members read the project although none of them is on its own member list.
    assert!(p.ok(p.get(&format!("/projects/{}/members", c.w.project), &c.rahul))["members"].as_array().unwrap().iter().all(|m| m["name"] != "rahul"));
    for who in ["Admin", "priya", "rahul"] {
        assert!(names.contains(&who), "{who} can open the project: {names:?}");
    }
    assert!(!names.contains(&"olga"), "an org member outside the workspace cannot: {names:?}");
    let o = p.get(&path, &c.outsider);
    assert!(o.0 == 403 || o.0 == 404, "{o:?}");
}

#[test]
fn an_owner_who_lost_access_cannot_publish_and_bad_input_is_refused() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}/check-digests", c.w.project);
    let refused = p.post(&path, &c.outsider, digest("2026-W47"));
    assert!(refused.0 == 403 || refused.0 == 404, "{refused:?}");
    assert_eq!(p.post(&path, &c.rahul, json!({"checkKey": "k", "period": "2026-W47", "body": "x", "health": "fine"})).0, 400);
    assert_eq!(p.post(&path, &c.rahul, json!({"checkKey": "a b", "period": "2026-W47", "body": "x", "health": "on_track"})).0, 400);
    assert_eq!(p.post(&path, &c.rahul, json!({"checkKey": "k", "period": "2026-W47", "body": "x", "health": "on_track", "to": "a@b.c"})).0, 400);
    let secret = p.post(&path, &c.rahul, json!({"checkKey": "k", "period": "p1", "body": "token ghp_0123456789abcdefghijklmnopqrstuvwxyzAB", "health": "on_track"}));
    assert_eq!(secret.0, 400, "{secret:?}");
    assert_eq!(p.ok(p.get(&format!("/projects/{}/updates", c.w.project), &c.rahul))["updates"].as_array().unwrap().len(), 0);
}

#[test]
fn a_digest_never_leaves_mini_through_a_webhook() {
    let p = start();
    let c = crew(&p);
    let base = format!("/orgs/{}/webhooks", c.w.org);
    // An org audit feed that takes every event.
    let hook = p.ok(p.post(&base, &c.w.op, json!({"url": "https://hooks.example.test/mini", "secret": "0123456789abcdef"})));
    let hook = hook["webhook"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/projects/{}/check-digests", c.w.project), &c.rahul, digest("2026-W47")));
    // The control: an ordinary update made by hand is delivered as `project_update.created`.
    assert_eq!(p.post(&format!("/projects/{}/updates", c.w.project), &c.rahul, json!({"health": "on_track", "body": "By hand"})).0, 201);
    let deliveries = p.ok(p.get(&format!("{base}/{hook}/deliveries"), &c.w.op))["deliveries"].clone();
    let rows = deliveries.as_array().unwrap();
    let actions: Vec<&str> = rows.iter().filter_map(|d| d["eventAction"].as_str()).collect();
    assert_eq!(actions.iter().filter(|a| a.starts_with("project_update")).count(), 1, "only the hand-made update: {actions:?}");
    // The audit feed learns that a digest was published, never what it said or its title.
    let audit = rows.iter().find(|d| d["eventAction"] == "project_check.publish").expect("audited");
    let text = audit.to_string();
    assert!(!text.contains("Run the suite") && !text.contains("Weekly digest"), "{text}");
}

#[test]
fn the_owner_sees_who_opened_the_digest() {
    let p = start();
    let c = crew(&p);
    let up = p.ok(p.post(&format!("/projects/{}/check-digests", c.w.project), &c.rahul, digest("2026-W47")));
    let id = up["update"]["id"].as_str().unwrap().to_string();
    let seen = format!("/project-updates/{id}/seen");
    assert_eq!(p.ok(p.get(&seen, &c.rahul))["count"], 0);
    // The author opening their own digest is not "someone saw it".
    assert_eq!(p.ok(p.post(&seen, &c.rahul, json!({})))["recorded"], false);
    assert_eq!(p.ok(p.post(&seen, &c.priya, json!({})))["recorded"], true);
    assert_eq!(p.ok(p.post(&seen, &c.priya, json!({})))["recorded"], false, "a second look is not a second view");
    let r = p.ok(p.get(&seen, &c.rahul));
    assert_eq!(r["count"], 1);
    assert_eq!(r["seen"][0]["name"], "priya");
    // Someone who cannot see the project cannot mark or read it.
    let o = p.post(&seen, &c.outsider, json!({}));
    assert!(o.0 == 403 || o.0 == 404, "{o:?}");
}
