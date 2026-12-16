//! Release readiness decision records (Prompt 60): two teams' accepted deliverables, checks, risks and evidence in one
//! read-only record; sign-offs tied to the version seen; freeze on both leads' Proceed/Hold; changed evidence is a new
//! version; a failing check, a revoked link, a late conflicting update and an unrelated reviewer.

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Release {
    w: World,
    eng_lead: String,
    sup_lead: String,
    eng_dev: String,
    legal: String,
    record: String,
}

fn recs(org: &str) -> String {
    format!("/orgs/{org}/release-records")
}
fn rec(r: &Release) -> String {
    format!("{}/{}", recs(&r.w.org), r.record)
}
fn code(v: &Value) -> &str {
    v["error"]["detail"]["code"].as_str().unwrap_or("")
}

fn artifact(id: &str, hash: &str) -> Value {
    json!({"id": id, "kind": "artifact", "title": format!("Deliverable {id}"), "deliverable": {"id": format!("del-{id}"), "contentHash": hash, "accepted": true}})
}
fn check(id: &str, status: &str) -> Value {
    json!({"id": id, "kind": "check", "title": format!("Check {id}"), "status": status, "detail": "CI run 41"})
}
fn risk(id: &str, status: &str) -> Value {
    json!({"id": id, "kind": "risk", "title": format!("Risk {id}"), "status": status, "detail": "Rollback untested on Android"})
}

/// Engineering and Support, each with a lead; Legal is an unrelated team; an open readiness record between the first two.
fn release(p: &TestPortal) -> Release {
    let w = world(p);
    let lead = |ws: &str, email: &str| {
        let (t, id) = p.join(&w.op, &w.org, email, "member", &[ws]);
        p.ok(p.patch(&format!("/workspaces/{ws}"), &w.op, json!({"leadUserId": id})));
        t
    };
    let eng_lead = lead(&w.eng, "elena@acme.test");
    let sup_lead = lead(&w.support, "sam@acme.test");
    let (eng_dev, _) = p.join(&w.op, &w.org, "dev@acme.test", "member", &[&w.eng]);
    let legal_ws = p.ok(p.post(&format!("/orgs/{}/workspaces", w.org), &w.op, json!({"name": "Legal"})))["workspace"]["id"].as_str().unwrap().to_string();
    let legal = lead(&legal_ws, "lou@acme.test");
    let made = p.ok(p.post(&recs(&w.org), &eng_lead, json!({"title": "Mini 1.4 release", "workspaceIds": [w.eng, w.support]})));
    assert_eq!(made["record"]["state"], "open");
    assert_eq!(made["selected"]["version"], 1);
    let record = made["record"]["id"].as_str().unwrap().to_string();
    Release { w, eng_lead, sup_lead, eng_dev, legal, record }
}

/// Each lead puts items in; returns the latest version view.
fn fill(p: &TestPortal, r: &Release, eng: Vec<Value>, sup: Vec<Value>) -> Value {
    let v = p.ok(p.post(&format!("{}/items", rec(r)), &r.eng_lead, json!({"baseVersion": 1, "items": eng})));
    let n = v["record"]["latestVersion"].as_i64().unwrap();
    p.ok(p.post(&format!("{}/items", rec(r)), &r.sup_lead, json!({"baseVersion": n, "items": sup})))
}

fn sign(p: &TestPortal, r: &Release, token: &str, v: &Value) -> Resp {
    p.post(&format!("{}/signoff", rec(r)), token, json!({"version": v["selected"]["version"], "contentHash": v["selected"]["contentHash"], "note": "reviewed"}))
}
fn decide(p: &TestPortal, r: &Release, token: &str, v: &Value, choice: &str, reason: &str) -> Resp {
    p.post(&format!("{}/decision", rec(r)), token, json!({"version": v["selected"]["version"], "contentHash": v["selected"]["contentHash"], "choice": choice, "reason": reason}))
}
fn actions(p: &TestPortal, r: &Release) -> Vec<String> {
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=release_record&limit=100", r.w.org), &r.w.op));
    a["audit"].as_array().unwrap().iter().map(|x| x["action"].as_str().unwrap().to_string()).collect()
}

#[test]
fn both_leads_decide_and_a_new_owner_can_read_why_later() {
    let p = start();
    let r = release(&p);
    let v = fill(&p, &r, vec![artifact("api", "sha256:aaa"), check("ci", "pass")], vec![artifact("docs", "sha256:bbb"), check("smoke", "fail"), risk("android", "open")]);
    assert_eq!(v["selected"]["version"], 3);
    assert_eq!(v["readOnly"], true);
    // the failing check and the open risk are visible as such
    assert_eq!(v["selected"]["unresolved"]["failingChecks"], json!(["smoke"]));
    assert_eq!(v["selected"]["unresolved"]["openRisks"], json!(["android"]));

    assert_eq!(sign(&p, &r, &r.eng_lead, &v).0, 200);
    // deciding needs the sign-off first
    let (st, e) = decide(&p, &r, &r.sup_lead, &v, "hold", "smoke is red");
    assert_eq!((st, code(&e)), (409, "signoff_required"));
    assert_eq!(sign(&p, &r, &r.sup_lead, &v).0, 200);
    // a decision needs a reason
    assert_eq!(decide(&p, &r, &r.eng_lead, &v, "proceed", "  ").0, 400);
    assert_eq!(decide(&p, &r, &r.eng_lead, &v, "maybe", "x").0, 400);
    let after_one = p.ok(decide(&p, &r, &r.eng_lead, &v, "proceed", "API deliverable accepted; CI green"));
    assert_eq!(after_one["record"]["state"], "open");
    assert_eq!(after_one["selected"]["agreement"], "pending");
    let (st, e) = decide(&p, &r, &r.eng_lead, &v, "hold", "changed my mind");
    assert_eq!((st, code(&e)), (409, "already_decided"));

    let done = p.ok(decide(&p, &r, &r.sup_lead, &v, "hold", "smoke check fails and the Android rollback is untested"));
    assert_eq!(done["record"]["state"], "frozen");
    assert_eq!(done["record"]["frozenVersion"], 3);
    assert_eq!(done["record"]["outcome"], "hold");
    assert_eq!(done["selected"]["agreement"], "split");

    // a new owner (a plain member of one team) opens it later and can tell who agreed, what was open and why
    let later = p.ok(p.get(&rec(&r), &r.eng_dev));
    assert_eq!(later["viewer"], json!({"workspaceId": r.w.eng, "isLead": false, "canAct": false}));
    assert_eq!(later["record"]["outcome"], "hold");
    let teams = later["record"]["teams"].as_array().unwrap();
    assert_eq!(teams.iter().map(|t| t["decision"].as_str().unwrap()).collect::<Vec<_>>(), vec!["proceed", "hold"]);
    assert_eq!(later["selected"]["unresolved"]["failingChecks"], json!(["smoke"]));
    let reasons: Vec<&str> = later["actions"].as_array().unwrap().iter().filter(|a| a["kind"] == "decision").map(|a| a["note"].as_str().unwrap()).collect();
    assert!(reasons.iter().any(|x| x.contains("Android rollback")), "{reasons:?}");
    assert_eq!(later["actions"].as_array().unwrap().iter().filter(|a| a["kind"] == "signoff").count(), 2);
    assert_eq!(later["selected"]["items"].as_array().unwrap().len(), 5);

    // decisions are on the audit trail; nothing else happened
    let acts = actions(&p, &r);
    for want in ["release_record.create", "release_record.items", "release_record.signoff", "release_record.decision", "release_record.freeze"] {
        assert!(acts.iter().any(|a| a == want), "{want} missing in {acts:?}");
    }
}

#[test]
fn a_frozen_record_never_changes() {
    let p = start();
    let r = release(&p);
    let v = fill(&p, &r, vec![artifact("api", "sha256:aaa")], vec![check("smoke", "pass")]);
    for t in [&r.eng_lead, &r.sup_lead] {
        p.ok(sign(&p, &r, t, &v));
    }
    p.ok(decide(&p, &r, &r.eng_lead, &v, "proceed", "ready"));
    let done = p.ok(decide(&p, &r, &r.sup_lead, &v, "proceed", "ready"));
    assert_eq!(done["record"]["outcome"], "proceed");
    let hash = done["selected"]["contentHash"].clone();

    // a late update is rejected with a typed error, whoever sends it, and nothing lands on the frozen version
    let late = p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 3, "items": [check("smoke", "fail")]}));
    assert_eq!((late.0, code(&late.1)), (409, "record_frozen"));
    assert_eq!(late.1["error"]["detail"]["frozenVersion"], 3);
    assert_eq!(code(&p.post(&format!("{}/items", rec(&r)), &r.eng_lead, json!({"baseVersion": 99, "items": [check("x", "pass")]})).1), "record_frozen");
    assert_eq!(code(&sign(&p, &r, &r.eng_lead, &v).1), "record_frozen");
    assert_eq!(code(&decide(&p, &r, &r.eng_lead, &v, "hold", "late").1), "record_frozen");
    assert_eq!(code(&p.post(&format!("{}/sync", rec(&r)), &r.eng_lead, json!({})).1), "record_frozen");
    let again = p.ok(p.get(&rec(&r), &r.sup_lead));
    assert_eq!((again["selected"]["contentHash"].clone(), again["record"]["latestVersion"].clone()), (hash, json!(3)));
    assert_eq!(again["actions"].as_array().unwrap().len(), 4);
}

#[test]
fn changed_evidence_needs_a_fresh_signoff_and_old_versions_stay_readable() {
    let p = start();
    let r = release(&p);
    let v3 = fill(&p, &r, vec![artifact("api", "sha256:aaa")], vec![check("smoke", "pass")]);
    assert_eq!(sign(&p, &r, &r.eng_lead, &v3).0, 200);
    assert_eq!(code(&sign(&p, &r, &r.eng_lead, &v3).1), "already_signed");
    // Support re-runs the check and it now fails: a new version
    let v4 = p.ok(p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 3, "items": [check("smoke", "fail")]})));
    assert_eq!(v4["record"]["latestVersion"], 4);
    assert_ne!(v4["selected"]["contentHash"], v3["selected"]["contentHash"]);
    // the sign-off on version 3 does not carry over
    let (st, e) = decide(&p, &r, &r.eng_lead, &v3, "proceed", "ok");
    assert_eq!((st, code(&e)), (409, "stale_version"));
    assert_eq!(e["error"]["detail"]["currentVersion"], 4);
    assert_eq!(code(&sign(&p, &r, &r.sup_lead, &v3).1), "stale_version");
    let (st, e) = decide(&p, &r, &r.eng_lead, &v4, "proceed", "ok");
    assert_eq!((st, code(&e)), (409, "signoff_required"));
    // a sign-off must name the hash that was shown
    let bad = p.post(&format!("{}/signoff", rec(&r)), &r.eng_lead, json!({"version": 4, "contentHash": v3["selected"]["contentHash"]}));
    assert_eq!((bad.0, code(&bad.1)), (409, "version_mismatch"));
    // the earlier version and its sign-off are intact
    let old = p.ok(p.get(&format!("{}?version=3", rec(&r)), &r.sup_lead));
    assert_eq!(old["selected"]["items"].as_array().unwrap().iter().find(|i| i["id"] == "smoke").unwrap()["status"], "pass");
    assert_eq!(old["selected"]["isLatest"], false);
    assert_eq!(old["versions"][2]["signoffs"], 1);
    assert_eq!(old["versions"][3]["signoffs"], 0);
    let signed = old["actions"].as_array().unwrap().iter().find(|a| a["kind"] == "signoff").unwrap().clone();
    assert_eq!((signed["version"].clone(), signed["contentHash"].clone()), (json!(3), v3["selected"]["contentHash"].clone()));
    assert!(signed["seenItems"]["smoke"].is_string(), "the sign-off keeps the hash of each item seen");
    assert_eq!(p.get(&format!("{}?version=9", rec(&r)), &r.sup_lead).0, 404);
    // an unchanged resend makes no new version
    let same = p.ok(p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 4, "items": [check("smoke", "fail")]})));
    assert_eq!(same["record"]["latestVersion"], 4);
}

#[test]
fn a_conflicting_late_update_is_refused_not_overwritten() {
    let p = start();
    let r = release(&p);
    let v = fill(&p, &r, vec![artifact("api", "sha256:aaa")], vec![check("smoke", "pass")]);
    assert_eq!(v["record"]["latestVersion"], 3);
    // both leads read version 3; Engineering writes first, Support's write is based on a stale read
    p.ok(p.post(&format!("{}/items", rec(&r)), &r.eng_lead, json!({"baseVersion": 3, "items": [risk("perf", "open")]})));
    let late = p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 3, "items": [check("smoke", "fail")]}));
    assert_eq!((late.0, code(&late.1)), (409, "stale_version"));
    assert_eq!(late.1["error"]["detail"]["currentVersion"], 4);
    let now = p.ok(p.get(&rec(&r), &r.sup_lead));
    assert_eq!(now["record"]["latestVersion"], 4);
    assert_eq!(now["selected"]["items"].as_array().unwrap().iter().find(|i| i["id"] == "smoke").unwrap()["status"], "pass");
    // a lead cannot rewrite the other team's item, nor submit an unaccepted deliverable
    assert_eq!(p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 4, "items": [check("perf", "pass")]})).0, 403);
    let mut unaccepted = artifact("x", "h");
    unaccepted["deliverable"]["accepted"] = json!(false);
    assert_eq!(p.post(&format!("{}/items", rec(&r)), &r.sup_lead, json!({"baseVersion": 4, "items": [unaccepted]})).0, 400);
}

#[test]
fn a_revoked_evidence_link_stays_visible_and_forces_a_new_version() {
    let p = start();
    let r = release(&p);
    let snap = p.ok(p.post(&format!("/orgs/{}/snapshots", r.w.org), &r.eng_lead, json!({"title": "Load test", "kind": "report", "content": "p95 120ms"})));
    let snap_id = snap["snapshot"]["id"].as_str().unwrap().to_string();
    let evidence = json!({"id": "load", "kind": "evidence", "title": "Load test report", "status": "live", "snapshotId": snap_id});
    let v = fill(&p, &r, vec![artifact("api", "sha256:aaa"), evidence], vec![check("smoke", "pass")]);
    assert_eq!(sign(&p, &r, &r.eng_lead, &v).0, 200);
    assert_eq!(p.post(&format!("{}/items", rec(&r)), &r.eng_lead, json!({"baseVersion": 3, "items": [{"id": "x", "kind": "evidence", "title": "t", "status": "live", "snapshotId": "nope"}]})).0, 400);

    // the link is revoked after the sign-off
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{snap_id}", r.w.org), &r.eng_lead));
    let seen = p.ok(p.get(&rec(&r), &r.sup_lead));
    let load = seen["selected"]["items"].as_array().unwrap().iter().find(|i| i["id"] == "load").unwrap().clone();
    assert_eq!((load["status"].clone(), load["currentStatus"].clone(), load["changedSinceVersion"].clone()), (json!("live"), json!("revoked"), json!(true)));
    assert_eq!(seen["needsSync"], true);
    // nobody can sign or decide on the stale picture
    assert_eq!(code(&sign(&p, &r, &r.sup_lead, &seen).1), "evidence_changed");
    // recording the change is a new version, with a reason; the old one is untouched
    let synced = p.ok(p.post(&format!("{}/sync", rec(&r)), &r.sup_lead, json!({})));
    assert_eq!(synced["record"]["latestVersion"], 4);
    assert_eq!(synced["selected"]["unresolved"]["revokedEvidence"], json!(["load"]));
    assert_eq!(synced["needsSync"], false);
    assert!(synced["selected"]["reason"].as_str().unwrap().contains("load"));
    let old = p.ok(p.get(&format!("{}?version=3", rec(&r)), &r.sup_lead));
    assert_eq!(old["selected"]["unresolved"]["revokedEvidence"], json!([]));
    assert_eq!(old["versions"][2]["signoffs"], 1);
    // fresh sign-off is needed on version 4
    let (st, e) = decide(&p, &r, &r.eng_lead, &synced, "proceed", "ok");
    assert_eq!((st, code(&e)), (409, "signoff_required"));
    assert_eq!(sign(&p, &r, &r.eng_lead, &synced).0, 200);
    assert!(actions(&p, &r).iter().any(|a| a == "release_record.sync"));
    // syncing again changes nothing
    assert_eq!(p.ok(p.post(&format!("{}/sync", rec(&r)), &r.sup_lead, json!({})))["record"]["latestVersion"], 4);
}

#[test]
fn only_the_two_teams_see_a_record_and_only_their_leads_act() {
    let p = start();
    let r = release(&p);
    let v = fill(&p, &r, vec![artifact("api", "sha256:aaa")], vec![check("smoke", "pass")]);
    let hash = v["selected"]["contentHash"].clone();
    let body = json!({"version": 3, "contentHash": hash, "choice": "proceed", "reason": "x"});

    // a reviewer from an unrelated team (even that team's lead), the org admin outside both teams, and an outsider get nothing
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    let (boss, _) = p.join(&r.w.op, &r.w.org, "boss@acme.test", "admin", &[]);
    for t in [&r.legal, &boss, &stranger] {
        assert_eq!(p.get(&rec(&r), t).0, 404, "read");
        assert_eq!(p.post(&format!("{}/signoff", rec(&r)), t, json!({"version": 3, "contentHash": hash})).0, 404, "signoff");
        assert_eq!(p.post(&format!("{}/decision", rec(&r)), t, body.clone()).0, 404, "decision");
        assert_eq!(p.post(&format!("{}/items", rec(&r)), t, json!({"baseVersion": 3, "items": [check("z", "pass")]})).0, 404, "items");
    }
    for t in [&r.legal, &boss] {
        assert_eq!(p.ok(p.get(&recs(&r.w.org), t))["records"], json!([]), "list");
    }
    assert_eq!(p.get(&recs(&r.w.org), &stranger).0, 404);
    // a plain team member reads but cannot change, sign or decide
    assert_eq!(p.ok(p.get(&recs(&r.w.org), &r.eng_dev))["records"].as_array().unwrap().len(), 1);
    assert_eq!(p.get(&rec(&r), &r.eng_dev).0, 200);
    assert_eq!(p.post(&format!("{}/signoff", rec(&r)), &r.eng_dev, json!({"version": 3, "contentHash": hash})).0, 403);
    assert_eq!(p.post(&format!("{}/decision", rec(&r)), &r.eng_dev, body.clone()).0, 403);
    assert_eq!(p.post(&format!("{}/items", rec(&r)), &r.eng_dev, json!({"baseVersion": 3, "items": [check("z", "pass")]})).0, 403);
    // opening a record needs being a lead of one of its teams, and two distinct teams of this org
    let mk = |t: &str, ws: Value| p.post(&recs(&r.w.org), t, json!({"title": "t", "workspaceIds": ws})).0;
    assert_eq!(mk(&r.eng_dev, json!([r.w.eng, r.w.support])), 403);
    assert_eq!(mk(&r.legal, json!([r.w.eng, r.w.support])), 403);
    assert_eq!(mk(&r.eng_lead, json!([r.w.eng, r.w.eng])), 400);
    assert_eq!(mk(&r.eng_lead, json!([r.w.eng])), 400);
    assert_eq!(mk(&r.eng_lead, json!([r.w.eng, "nope"])), 400);
    // unauthenticated
    assert_eq!(p.call("GET", &rec(&r), None, None).0, 401);
}

/// Opt-in: drive the actual rendered component without enabling the beta navigation.
#[test]
#[ignore = "requires installed Portal JS dependencies and Corepack"]
fn rendered_two_team_release_decision() {
    let p = start();
    let r = release(&p);
    let v = fill(
        &p,
        &r,
        vec![artifact("runtime", "sha256:fixture"), check("ci", "pass")],
        vec![check("smoke", "fail"), risk("rollback", "open")],
    );
    let version = v["selected"]["version"].as_i64().unwrap();
    let hash = v["selected"]["contentHash"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run",
            "src/release-readiness-hidden.test.ts", "-t", "real Portal two-team"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P60_LOOPBACK", &p.base)
        .env("MINI_P60_ORG", &r.w.org)
        .env("MINI_P60_RECORD", &r.record)
        .env("MINI_P60_ENGINEERING", &r.eng_lead)
        .env("MINI_P60_SUPPORT", &r.sup_lead)
        .env("MINI_P60_READER", &r.eng_dev)
        .env("MINI_P60_VERSION", version.to_string())
        .env("MINI_P60_HASH", hash)
        .status()
        .unwrap();
    assert!(status.success());
    let record = p.ok(p.get(&rec(&r), &r.eng_dev));
    assert_eq!(record["record"]["frozenVersion"], version + 1);
    assert_eq!(record["record"]["outcome"], "hold");
    assert_ne!(record["selected"]["contentHash"], hash);
    let receipts = record["actions"].as_array().unwrap();
    assert_eq!(receipts.len(), 5);
    assert_eq!(receipts.iter().filter(|a| a["version"] == version).count(), 1);
    assert!(receipts.iter().filter(|a| a["version"] == version).all(|a| a["kind"] == "signoff"));
    assert_eq!(actions(&p, &r).into_iter().filter(|a| a == "release_record.freeze").count(), 1);
}
