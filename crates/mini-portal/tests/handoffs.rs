//! Person-to-person handoff of a parked Agent run (Prompt 43, Portal side): offer, accept, decline, withdraw, races,
//! access checks, local-only steps, expiry and the audit trail.

mod common;
use common::*;
use serde_json::{json, Value};

struct Team {
    c: Crew,
    /// Owner of the run: member of the project, in Engineering and Support.
    rita: String,
    /// Teammate: member of the project, in Engineering only.
    bob: String,
    bob_id: String,
    /// Project viewer.
    vic: String,
    vic_id: String,
    /// Org member outside the project.
    nina: String,
    nina_id: String,
    /// Evidence everyone in Engineering can open.
    eng_snap: String,
    /// Evidence only Support can open.
    support_snap: String,
}

fn team(p: &TestPortal) -> Team {
    let c = crew(p);
    let (rita, rita_id) = p.join(&c.w.op, &c.w.org, "rita@acme.test", "member", &[&c.w.eng, &c.w.support]);
    let (bob, bob_id) = p.join(&c.w.op, &c.w.org, "bob@acme.test", "member", &[&c.w.eng]);
    let (vic, vic_id) = p.join(&c.w.op, &c.w.org, "vic@acme.test", "member", &[&c.w.eng]);
    let (nina, nina_id) = p.join(&c.w.op, &c.w.org, "nina@acme.test", "member", &[&c.w.eng]);
    let members = json!({"members": [
        {"userId": rita_id, "role": "member"}, {"userId": bob_id, "role": "member"}, {"userId": vic_id, "role": "viewer"},
    ]});
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, members));
    let snap = |body: Value| p.ok(p.post(&format!("/orgs/{}/snapshots", c.w.org), &rita, body))["snapshot"]["id"].as_str().unwrap().to_string();
    let eng_snap = snap(json!({"title": "Test log", "kind": "run", "content": "12 passed", "visibility": "org", "projectId": c.w.project}));
    let support_snap = snap(json!({"title": "Ticket", "kind": "note", "content": "customer repro", "visibility": "org", "workspaceId": c.w.support}));
    Team { c, rita, bob, bob_id, vic, vic_id, nina, nina_id, eng_snap, support_snap }
}

fn base(t: &Team) -> String {
    format!("/orgs/{}/handoffs", t.c.w.org)
}

fn summary(evidence: &[&str]) -> Value {
    json!({
        "task": "Release notes for 1.4",
        "note": "Drafted, waiting on tone",
        "completedSteps": [{"id": "s1", "title": "Collect changes"}],
        "evidence": evidence,
        "decision": {"question": "Formal or casual?", "options": ["formal", "casual"]},
        "nextSteps": [{"id": "s3", "title": "Write the draft"}],
        "localOnlySteps": [{"id": "s4", "title": "Run the local preview script"}],
    })
}

fn offer_body(t: &Team, run: &str, to: &str, evidence: &[&str]) -> Value {
    json!({"projectId": t.c.w.project, "runId": run, "toUserId": to, "summary": summary(evidence)})
}

/// Offers `run` from rita to bob and returns (id, version).
fn offer(p: &TestPortal, t: &Team, run: &str, evidence: &[&str]) -> (String, i64) {
    let h = p.ok(p.post(&base(t), &t.rita, offer_body(t, run, &t.bob_id, evidence)))["handoff"].clone();
    (h["id"].as_str().unwrap().to_string(), h["version"].as_i64().unwrap())
}

fn reason(r: &(u16, Value)) -> &str {
    r.1["error"]["detail"]["reason"].as_str().unwrap_or_default()
}

/// (action, actor email, detail.reason) of every handoff audit row, oldest first.
fn trail(p: &TestPortal, t: &Team) -> Vec<(String, String, String)> {
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=handoff&limit=200", t.c.w.org), &t.c.w.op));
    let mut rows: Vec<_> = a["audit"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            let s = |v: &Value| v.as_str().unwrap_or_default().to_string();
            (s(&r["action"]), s(&r["actor"]["email"]), s(&r["detail"]["reason"]))
        })
        .collect();
    rows.reverse();
    rows
}

#[test]
fn a_teammate_sees_the_offer_and_accepts_it_under_their_own_account() {
    let p = start();
    let t = team(&p);
    let (id, v) = offer(&p, &t, "run_a", &[&t.eng_snap]);
    assert_eq!(v, 1);

    let got = p.ok(p.get(&format!("{}/{id}", base(&t)), &t.bob))["handoff"].clone();
    assert_eq!(got["status"], "offered");
    assert_eq!(got["task"], "Release notes for 1.4");
    assert_eq!(got["note"], "Drafted, waiting on tone");
    assert_eq!(got["from"]["email"], "rita@acme.test");
    assert_eq!(got["completedSteps"], json!([{"id": "s1", "title": "Collect changes"}]));
    assert_eq!(got["decision"]["question"], "Formal or casual?");
    assert_eq!(got["nextSteps"], json!([{"id": "s3", "title": "Write the draft"}]));
    assert_eq!(got["localOnlySteps"], json!([{"id": "s4", "title": "Run the local preview script"}]));
    assert_eq!(got["evidence"], json!([{"snapshotId": t.eng_snap, "title": "Test log", "accessible": true}]));
    assert!(!got.to_string().contains("token"), "no link token, credential or terminal state is carried");

    let received = p.ok(p.get(&base(&t), &t.bob));
    assert_eq!(received["received"].as_array().unwrap().len(), 1);
    assert_eq!(received["sent"].as_array().unwrap().len(), 0);
    assert_eq!(p.ok(p.get(&base(&t), &t.rita))["sent"][0]["id"], id.as_str());
    // nobody else can see it
    assert_eq!(p.get(&format!("{}/{id}", base(&t)), &t.nina).0, 404);

    let done = p.ok(p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1, "choice": "casual", "continueStep": "s3"})));
    let h = &done["handoff"];
    assert_eq!(h["status"], "accepted");
    assert_eq!(h["version"], 2);
    assert_eq!(h["choice"], "casual");
    assert_eq!(h["continueStep"], "s3");
    assert_eq!(h["decidedBy"]["email"], "bob@acme.test");
    // the run now has one owner: no second offer, no second answer
    assert_eq!(reason(&p.post(&base(&t), &t.rita, offer_body(&t, "run_a", &t.bob_id, &[]))), "duplicate_offer");
    assert_eq!(reason(&p.post(&format!("{}/{id}/withdraw", base(&t)), &t.rita, json!({"version": 2}))), "stale");

    let actions: Vec<_> = trail(&p, &t).into_iter().map(|(a, who, r)| format!("{a}:{who}:{r}")).collect();
    assert_eq!(
        actions,
        [
            "handoff.offer:rita@acme.test:",
            "handoff.accept:bob@acme.test:",
            "handoff.refuse:rita@acme.test:duplicate_offer",
            "handoff.refuse:rita@acme.test:stale",
        ]
    );
}

#[test]
fn the_teammate_declines_and_the_owner_may_offer_again() {
    let p = start();
    let t = team(&p);
    let (id, _) = offer(&p, &t, "run_b", &[]);
    let r = p.ok(p.post(&format!("{}/{id}/decline", base(&t)), &t.bob, json!({"version": 1, "reason": "On leave"})));
    assert_eq!(r["handoff"]["status"], "declined");
    assert_eq!(r["handoff"]["reason"], "On leave");
    // the owner cannot answer for the teammate, and a declined offer frees the run
    let (again, _) = offer(&p, &t, "run_b", &[]);
    let r = p.post(&format!("{}/{again}/accept", base(&t)), &t.rita, json!({"version": 1}));
    assert_eq!((r.0, reason(&r)), (403, "not_recipient"));
}

#[test]
fn the_owner_withdraws_and_a_racing_accept_loses() {
    let p = start();
    let t = team(&p);
    let (id, v) = offer(&p, &t, "run_c", &[]);
    let w = p.ok(p.post(&format!("{}/{id}/withdraw", base(&t)), &t.rita, json!({"version": v, "reason": "Fixed it myself"})));
    assert_eq!(w["handoff"]["status"], "withdrawn");
    let late = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": v}));
    assert_eq!((late.0, reason(&late)), (409, "stale"));
    assert_eq!(late.1["error"]["detail"]["status"], "withdrawn");
    // the teammate cannot withdraw someone else's offer
    let (other, _) = offer(&p, &t, "run_c", &[]);
    let r = p.post(&format!("{}/{other}/withdraw", base(&t)), &t.bob, json!({"version": 1}));
    assert_eq!((r.0, reason(&r)), (403, "not_owner"));
}

#[test]
fn two_simultaneous_accepts_have_exactly_one_winner() {
    let p = start();
    let t = team(&p);
    let (id, v) = offer(&p, &t, "run_d", &[]);
    let path = format!("{}/{id}/accept", base(&t));
    let results: Vec<(u16, Value)> = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&path, &t.bob, json!({"version": v, "choice": "formal"})));
        let b = s.spawn(|| p.post(&path, &t.bob, json!({"version": v, "choice": "casual"})));
        vec![a.join().unwrap(), b.join().unwrap()]
    });
    let codes: Vec<u16> = results.iter().map(|r| r.0).collect();
    assert_eq!(codes.iter().filter(|c| **c == 200).count(), 1, "one winner: {codes:?}");
    let loser = results.iter().find(|r| r.0 != 200).unwrap();
    assert_eq!((loser.0, reason(loser)), (409, "stale"));
    let winner = results.iter().find(|r| r.0 == 200).unwrap();
    let final_state = p.ok(p.get(&format!("{}/{id}", base(&t)), &t.rita))["handoff"].clone();
    assert_eq!(final_state["choice"], winner.1["handoff"]["choice"]);
    assert_eq!(final_state["version"], 2);
}

#[test]
fn a_teammate_without_access_to_the_evidence_is_refused_and_gains_nothing() {
    let p = start();
    let t = team(&p);
    let (id, _) = offer(&p, &t, "run_e", &[&t.eng_snap, &t.support_snap]);
    let seen = p.ok(p.get(&format!("{}/{id}", base(&t)), &t.bob))["handoff"]["evidence"].clone();
    assert_eq!(seen[1], json!({"snapshotId": t.support_snap, "accessible": false}), "no title of what bob cannot open");
    let r = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1}));
    assert_eq!((r.0, reason(&r)), (403, "evidence_not_accessible"));
    assert_eq!(r.1["error"]["detail"]["snapshotIds"], json!([t.support_snap]));
    // still open, and the snapshot is still closed to bob
    assert_eq!(p.ok(p.get(&format!("{}/{id}", base(&t)), &t.bob))["handoff"]["status"], "offered");
    let snaps = p.ok(p.get(&format!("/orgs/{}/snapshots", t.c.w.org), &t.bob));
    assert!(!snaps.to_string().contains(&t.support_snap));
    assert!(trail(&p, &t).iter().any(|(a, who, r)| a == "handoff.refuse" && who == "bob@acme.test" && r == "evidence_not_accessible"));
    // an owner cannot cite evidence they cannot open either
    let rita_id = got_id(&p, &t, &id);
    let r = p.post(&base(&t), &t.bob, json!({"projectId": t.c.w.project, "runId": "run_x", "toUserId": rita_id, "summary": summary(&[&t.support_snap])}));
    assert_eq!((r.0, reason(&r)), (403, "evidence_not_accessible"));
}

/// The owner's user id, as the offer names them.
fn got_id(p: &TestPortal, t: &Team, id: &str) -> String {
    p.ok(p.get(&format!("{}/{id}", base(t)), &t.bob))["handoff"]["from"]["id"].as_str().unwrap().to_string()
}

#[test]
fn a_local_only_step_cannot_move() {
    let p = start();
    let t = team(&p);
    let (id, _) = offer(&p, &t, "run_f", &[]);
    let r = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1, "continueStep": "s4"}));
    assert_eq!((r.0, reason(&r)), (400, "local_only_step"));
    let r = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1, "continueStep": "nope"}));
    assert_eq!(reason(&r), "unknown_step");
    let r = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1, "choice": "shouty"}));
    assert_eq!(reason(&r), "unknown_choice");
    // the decision can be left open
    assert_eq!(p.ok(p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1})))["handoff"]["choice"], Value::Null);
}

#[test]
fn only_people_on_the_project_hand_over_or_take_runs() {
    let p = start();
    let t = team(&p);
    let refused = |token: &str, to: &str, body_extra: Option<(&str, &str)>| {
        let mut b = offer_body(&t, "run_g", to, &[]);
        if let Some((k, v)) = body_extra {
            b[k] = json!(v);
        }
        p.post(&base(&t), token, b)
    };
    // a viewer cannot take a run; a non-member neither; a viewer or outsider cannot offer
    assert_eq!(reason(&refused(&t.rita, &t.vic_id, None)), "not_teammate");
    assert_eq!(reason(&refused(&t.rita, &t.nina_id, None)), "not_teammate");
    assert_eq!(reason(&refused(&t.vic, &t.bob_id, None)), "not_member");
    assert_eq!(reason(&refused(&t.nina, &t.bob_id, None)), "not_member");
    // an agent writing for the owner cannot hand over
    let r = refused(&t.rita, &t.bob_id, Some(("via", "Claude")));
    assert_eq!((r.0, reason(&r)), (403, "via_cannot_hand_off"));
    // a second live offer for the same run
    offer(&p, &t, "run_g", &[]);
    let r = refused(&t.rita, &t.bob_id, None);
    assert_eq!((r.0, reason(&r)), (409, "duplicate_offer"));

    // the teammate removed between offer and accept
    let (id, _) = offer(&p, &t, "run_h", &[]);
    p.ok(p.put(&format!("/projects/{}/members", t.c.w.project), &t.c.w.op, json!({"members": [{"userId": t.vic_id, "role": "viewer"}]})));
    let r = p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version": 1}));
    assert_eq!((r.0, reason(&r)), (403, "not_teammate"));
    // an agent cannot answer for the teammate
    let r = p.post(&format!("{}/{id}/decline", base(&t)), &t.bob, json!({"version": 1, "via": "Claude"}));
    assert_eq!(reason(&r), "via_cannot_hand_off");
    let refusals = trail(&p, &t).into_iter().filter(|(a, _, _)| a == "handoff.refuse").count();
    assert_eq!(refusals, 8, "every refusal is audited");
}

#[test]
fn the_summary_carries_only_what_the_teammate_may_see() {
    let p = start();
    let t = team(&p);
    let with = |patch: Value| {
        let mut s = summary(&[]);
        for (k, v) in patch.as_object().unwrap() {
            s[k] = v.clone();
        }
        p.post(&base(&t), &t.rita, json!({"projectId": t.c.w.project, "runId": "run_i", "toUserId": t.bob_id, "summary": s}))
    };
    // unknown keys: personal files, terminals, approvals, credentials
    for key in ["terminal", "files", "approvals", "providerCredentials"] {
        let r = with(json!({key: "x"}));
        assert_eq!(r.0, 400, "{key} is refused");
    }
    assert_eq!(with(json!({"nextSteps": [{"id": "s3", "title": "x", "approved": true}]})).0, 400);
    // secrets
    let r = with(json!({"note": "use ghp_R8x2Lq9ZtP4vN7mK1sW3yB6cD0fH5jG2aE8u to push"}));
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("secrets_detected")));
    // oversized: every field within its own limit, the whole over 32 KB
    let steps = |prefix: &str| (0..50).map(|i| json!({"id": format!("{prefix}{i}"), "title": "x".repeat(200)})).collect::<Vec<_>>();
    let r = with(json!({"completedSteps": steps("d"), "nextSteps": steps("n"), "localOnlySteps": steps("l"), "note": "y".repeat(4000)}));
    assert_eq!(r.0, 400);
    assert!(r.1["error"]["message"].as_str().unwrap_or_default().contains("32 KB"), "{}", r.1);
    // malformed
    assert_eq!(with(json!({"decision": {"question": ""}})).0, 400);
    assert_eq!(with(json!({"completedSteps": [{"id": "s3", "title": "dup of a next step"}]})).0, 400);
    // and none of it was stored
    assert_eq!(p.ok(p.get(&base(&t), &t.rita))["sent"].as_array().unwrap().len(), 0);
}

/// The sweep that turns an overdue offer `expired` is covered by the store tests; over HTTP only the window is.
#[test]
fn an_offer_expires_within_the_allowed_window() {
    let p = start();
    let t = team(&p);
    let mut body = offer_body(&t, "run_j", &t.bob_id, &[]);
    body["expiresInSec"] = json!(60);
    assert_eq!(p.post(&base(&t), &t.rita, body.clone()).0, 400, "at least five minutes");
    body["expiresInSec"] = json!(300);
    let h = p.ok(p.post(&base(&t), &t.rita, body.clone()))["handoff"].clone();
    assert_eq!(h["expiresAt"].as_i64().unwrap() - h["createdAt"].as_i64().unwrap(), 300_000);
    body["expiresInSec"] = json!(8 * 24 * 3600);
    assert_eq!(p.post(&base(&t), &t.rita, body).0, 400, "at most seven days");
}
