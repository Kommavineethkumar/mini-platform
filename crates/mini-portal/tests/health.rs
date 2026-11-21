//! `GET /admin/health`: per-component service health for the portal operator (Prompt 49, phase 1).
//! Sign-in is probed for real; the subscriber, provider and backup readings are recorded through the board's
//! hooks (nothing in the portal emits them yet), so these tests drive those hooks and read the endpoint.

mod common;
use common::*;
use mini_portal::service::admin::Signal;
use serde_json::{json, Value};

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;

fn now() -> i64 {
    mini_contract::now_ms()
}

/// Everything fresh and healthy.
fn all_healthy(p: &TestPortal) {
    let h = p.portal.as_ref().unwrap().state().health();
    h.record_events(Signal::Healthy, "2 streams received the last event", now());
    h.record_provider(Signal::Healthy, "approved provider answered", now());
    h.record_backup(now() - HOUR, now());
}

fn comp<'a>(report: &'a Value, id: &str) -> &'a Value {
    report["components"].as_array().unwrap().iter().find(|c| c["id"] == id).unwrap_or_else(|| panic!("no component {id}"))
}

fn assert_only_affected(report: &Value, affected: &str, status: &str) {
    for c in report["components"].as_array().unwrap() {
        let id = c["id"].as_str().unwrap();
        assert!(c["observedAt"].as_i64().is_some(), "{id} carries an observed time");
        assert!(!c["nextCheck"].as_str().unwrap().is_empty(), "{id} has a next check");
        if id == affected {
            assert_eq!(c["status"], status, "{id}: {c}");
        } else {
            assert_eq!(c["status"], "healthy", "{id} should be untouched: {c}");
        }
    }
    assert_eq!(report["overall"], "attention");
    assert_eq!(report["attention"], json!([affected]));
}

#[test]
fn everything_observed_and_fresh_reads_healthy() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(r["overall"], "healthy");
    assert_eq!(r["attention"], json!([]));
    let ids: Vec<&str> = r["components"].as_array().unwrap().iter().map(|c| c["id"].as_str().unwrap()).collect();
    assert_eq!(ids, ["signIn", "events", "provider", "backup"]);
    assert_eq!(comp(&r, "backup")["policyMaxAgeMs"], 24 * HOUR);
}

#[test]
fn a_component_nobody_has_observed_is_unknown_never_healthy() {
    let p = start();
    let c = crew(&p);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(comp(&r, "signIn")["status"], "healthy", "sign-in is probed for real");
    for id in ["events", "provider", "backup"] {
        let c = comp(&r, id);
        assert_eq!(c["status"], "unknown", "{id}");
        assert!(c["observedAt"].is_null(), "{id} has no observed time to invent");
        assert!(!c["nextCheck"].as_str().unwrap().is_empty());
    }
    assert_eq!(r["overall"], "attention");
    assert_eq!(r["attention"], json!(["events", "provider", "backup"]));
}

#[test]
fn a_stopped_event_subscriber_shows_as_events_only() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let seen = now() - MIN;
    p.portal.as_ref().unwrap().state().health().record_events(Signal::Down, "no stream has acknowledged an event", seen);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "events", "down");
    assert_eq!(comp(&r, "events")["observedAt"], seen);
    assert!(comp(&r, "events")["affectedWorkflow"].as_str().unwrap().contains("updates"));
}

#[test]
fn a_shut_down_event_hub_is_down_without_any_recorded_report() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    p.portal.as_ref().unwrap().state().events().shutdown();
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "events", "down");
}

#[test]
fn a_degraded_provider_shows_as_provider_only() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let seen = now() - 2 * MIN;
    p.portal.as_ref().unwrap().state().health().record_provider(Signal::Degraded, "3 of the last 10 requests timed out", seen);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "provider", "degraded");
    assert_eq!(comp(&r, "provider")["observedAt"], seen);
}

#[test]
fn a_stale_backup_shows_as_backup_only_and_follows_the_policy() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let h = p.portal.as_ref().unwrap().state().health();
    let taken = now() - 3 * 24 * HOUR;
    h.record_backup(taken, now());
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "backup", "stale");
    assert_eq!(comp(&r, "backup")["lastBackupAt"], taken);
    // the same backup is fine under a four-day policy
    h.set_backup_max_age_ms(4 * 24 * HOUR);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_eq!(r["overall"], "healthy");
}

#[test]
fn an_old_healthy_report_reads_stale_not_healthy() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    let old = now() - 30 * MIN;
    p.portal.as_ref().unwrap().state().health().record_provider(Signal::Healthy, "approved provider answered", old);
    let r = p.ok(p.get("/admin/health", &c.w.op));
    assert_only_affected(&r, "provider", "stale");
    assert_eq!(comp(&r, "provider")["observedAt"], old);
    assert!(comp(&r, "provider")["ageMs"].as_i64().unwrap() >= 30 * MIN);
}

#[test]
fn only_the_portal_operator_may_read_it_and_it_holds_no_org_data() {
    let p = start();
    let c = crew(&p);
    all_healthy(&p);
    // an org's own owner-level people and plain members are refused, so is a caller without a session
    assert_eq!(p.get("/admin/health", &c.rahul).0, 403);
    assert_eq!(p.get("/admin/health", &c.priya).0, 403);
    assert_eq!(p.get("/admin/health", &c.lena).0, 403);
    assert_eq!(p.call("GET", "/admin/health", None, None).0, 401);
    // a task, a comment and a note exist; none of it can appear
    let t = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "TOPSECRET-TITLE", "notes": "TOPSECRET-NOTES"})));
    let id = t["task"]["id"].as_str().unwrap();
    p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "TOPSECRET-COMMENT"})));
    let body = p.ok(p.get("/admin/health", &c.w.op)).to_string().to_lowercase();
    for needle in ["topsecret", "acme", "priya", "rahul", "lena", "olga", "@", "password", "token", "secret", "engineering"] {
        assert!(!body.contains(needle), "the report must not contain {needle:?}: {body}");
    }
}
