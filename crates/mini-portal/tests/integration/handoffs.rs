//! Person-to-person handoff of a parked Agent run (Prompt 43, Portal side): offer, accept, decline, withdraw, races,
//! access checks, local-only steps, expiry and the audit trail.

use crate::common;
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

#[test]
fn accepted_recipient_can_preview_only_the_share_and_its_recorded_decision() {
    let p = start();
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_preview", &[&t.eng_snap]);
    let path = format!("{}/{id}/continuation", base(&t));
    assert_eq!(
        p.get(&path, &t.bob).0,
        404,
        "an open offer cannot be continued"
    );
    p.ok(p.post(
        &format!("{}/{id}/accept", base(&t)),
        &t.bob,
        json!({"version":version,"choice":"formal","continueStep":"s3"}),
    ));
    assert_eq!(p.get(&path, &t.rita).0, 404, "sender is not the recipient");
    assert_eq!(p.get(&path, &t.nina).0, 404);
    let preview = p.ok(p.get(&path, &t.bob))["preview"].clone();
    assert_eq!(
        preview,
        json!({
            "handoffId":id,"orgId":t.c.w.org,"projectId":t.c.w.project,"version":2,
            "task":"Release notes for 1.4","note":"Drafted, waiting on tone","decision":"Formal or casual?",
            "answer":"formal","completedSteps":[{"id":"s1","title":"Collect changes"}],
            "nextStep":"Write the draft","evidenceCount":1,
        })
    );
    assert_eq!(
        p.ok(p.get(&path, &t.bob))["preview"],
        preview,
        "previewing is not a transition"
    );
    let before = p.ok(p.get(&format!("{}/{id}", base(&t)), &t.bob));
    p.ok(p.delete(
        &format!("/orgs/{}/snapshots/{}", t.c.w.org, t.eng_snap),
        &t.rita,
    ));
    assert_eq!(
        p.get(&path, &t.bob).0,
        403,
        "evidence is checked again without granting it"
    );
    p.ok(p.delete(
        &format!("/projects/{}/members/{}", t.c.w.project, t.bob_id),
        &t.c.w.op,
    ));
    assert_eq!(p.get(&path, &t.bob).0, 404);
    assert_eq!(before["handoff"]["version"], 2);
}

#[test]
fn an_open_question_records_an_answer_without_copying_it_to_audit() {
    let p = start();
    let t = team(&p);
    let mut body = offer_body(&t, "run_open_question", &t.bob_id, &[]);
    body["summary"]["decision"]["options"] = json!([]);
    let receipt = p.ok(p.post(&base(&t), &t.rita, body))["handoff"].clone();
    let id = receipt["id"].as_str().unwrap();
    let answer = "Keep the tone plain and mention the release owner.";
    p.ok(p.post(
        &format!("{}/{id}/accept", base(&t)),
        &t.bob,
        json!({"version":1,"choice":answer}),
    ));
    assert_eq!(
        p.ok(p.get(&format!("{}/{id}/continuation", base(&t)), &t.bob))["preview"]["answer"],
        answer
    );
    let audit = p.ok(p.get(
        &format!("/orgs/{}/audit?action=handoff", t.c.w.org),
        &t.c.w.op,
    ));
    assert!(!audit.to_string().contains(answer));
}

#[test]
fn two_recipient_sessions_prepare_only_one_successor_and_restart_keeps_its_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_successor", &[]);
    let path = format!("{}/{id}/continuation", base(&t));
    let prepare = format!("{path}/prepare");
    let cancel = format!("{path}/cancel");
    let a = json!({"version":2,"requestId":"request-a","instruction":"Draft the release note."});
    let b = json!({"version":2,"requestId":"request-b","instruction":"Review the release checklist."});
    assert_eq!(p.post(&prepare, &t.bob, a.clone()).0, 404);
    p.ok(p.post(&format!("{}/{id}/accept",base(&t)), &t.bob, json!({"version":version})));
    assert_eq!(p.post(&prepare, &t.rita, a.clone()).0, 404);
    assert_eq!(p.post(&prepare, &t.nina, a.clone()).0, 404);
    assert_eq!(p.post(&prepare, &t.bob, json!({"version":1,"requestId":"old","instruction":"Stale review"})).0, 409);
    let second = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email":"bob@acme.test","password":"correct horse"}))))["token"]
        .as_str().unwrap().to_owned();
    assert_ne!(second, t.bob);
    let (first, other) = std::thread::scope(|s| {
        let first = s.spawn(|| p.post(&prepare, &t.bob, a.clone()));
        let other = p.post(&prepare, &second, b.clone());
        (first.join().unwrap(), other)
    });
    let (accepted, refused, request) = if first.0 == 200 { (first, other, a) } else { (other, first, b) };
    assert_eq!(accepted.0, 200);
    assert_eq!((refused.0, reason(&refused)), (409, "already_prepared"));
    let receipt = accepted.1["preparation"].clone();
    let successor = receipt["successorId"].as_str().unwrap();
    assert_eq!(receipt["instruction"], request["instruction"]);

    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&path, &second))["preparation"], receipt);
    let replay = p.ok(p.post(&prepare, &second, request.clone()));
    assert_eq!(replay["preparation"], receipt);
    assert_eq!(replay["replayed"], true);
    let changed = p.post(&prepare, &second, json!({"version":2,"requestId":request["requestId"],"instruction":"Changed on retry"}));
    assert_eq!((changed.0, reason(&changed)), (409, "preparation_changed"));
    assert_eq!(p.post(&cancel, &t.rita, json!({"version":2,"successorId":successor})).0, 404);
    p.ok(p.post(&cancel, &second, json!({"version":2,"successorId":successor})));
    assert!(p.ok(p.get(&path, &t.bob))["preparation"].is_null());
    let late = p.post(&prepare, &t.bob, request);
    assert_eq!((late.0, reason(&late)), (409, "preparation_canceled"));
    let newer = p.ok(p.post(&prepare, &t.bob, json!({"version":2,"requestId":"next","instruction":"Make a clean second draft."})));
    assert_ne!(newer["preparation"]["successorId"], successor);
    assert_eq!(p.post(&cancel, &second, json!({"version":2,"successorId":successor})).0, 409);
    assert_eq!(p.ok(p.get(&path, &second))["preparation"], newer["preparation"]);
    assert_eq!(p.ok(p.get(&format!("{}/{id}",base(&t)), &t.bob))["handoff"]["status"], "accepted");
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=handoff",t.c.w.org), &t.c.w.op));
    assert!(!audit.to_string().contains(receipt["instruction"].as_str().unwrap()));
}

#[test]
fn preparing_rechecks_current_access_at_write_time() {
    let p = start();
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_prepare_evidence", &[&t.eng_snap]);
    p.ok(p.post(&format!("{}/{id}/accept",base(&t)), &t.bob, json!({"version":version})));
    p.ok(p.delete(&format!("/orgs/{}/snapshots/{}",t.c.w.org,t.eng_snap), &t.rita));
    let path = format!("{}/{id}/continuation/prepare", base(&t));
    assert_eq!(p.post(&path, &t.bob, json!({"version":2,"requestId":"reviewed","instruction":"Continue with approved notes"})).0, 403);
    assert!(!trail(&p, &t).iter().any(|(action,_,_)| action == "handoff.prepare"));
}

#[test]
fn continuation_dispatch_receipt_is_one_use_and_the_saved_result_survives_restart() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_execute", &[]);
    p.ok(p.post(&format!("{}/{id}/accept",base(&t)), &t.bob, json!({"version":version})));
    let uri = format!("{}/{id}/continuation",base(&t));
    let prepared = p.ok(p.post(&format!("{uri}/prepare"), &t.bob,
        json!({"version":2,"requestId":"reviewed","instruction":"Draft one text paragraph."})));
    let successor = prepared["preparation"]["successorId"].as_str().unwrap();
    let start = format!("{uri}/start");
    let finish = format!("{uri}/finish");
    let a = json!({"version":2,"successorId":successor,"dispatchId":"device-one"});
    let b = json!({"version":2,"successorId":successor,"dispatchId":"device-two"});
    assert_eq!(p.post(&start, &t.rita, a.clone()).0, 404, "the former owner cannot start");
    let (first, second) = std::thread::scope(|s| {
        let first = s.spawn(|| p.post(&start, &t.bob, a.clone()));
        let second = p.post(&start, &t.bob, b.clone());
        (first.join().unwrap(), second)
    });
    let (won, lost, request) = if first.0 == 200 { (first, second, a) } else { (second, first, b) };
    assert_eq!(won.0, 200);
    assert_eq!((lost.0, reason(&lost)), (409, "dispatch_already_reserved"));
    assert_eq!(won.1["dispatch"]["dispatchId"], request["dispatchId"]);
    assert_eq!(p.ok(p.get(&uri, &t.bob))["preparation"]["state"], "unconfirmed");
    drop(p);
    let p = start_at(d.path(), false, vec![]);
    assert_eq!(p.post(&start, &t.bob, request.clone()).0, 409, "lost start receipt cannot reopen dispatch");
    assert_eq!(p.post(&format!("{uri}/cancel"), &t.bob, json!({"version":2,"successorId":successor})).0, 409);
    assert_eq!(p.post(&finish, &t.bob, json!({"version":2,"successorId":successor,"dispatchId":"wrong","output":"Unknown reply"})).0, 409);
    let completed = p.ok(p.post(&finish, &t.bob, json!({"version":2,"successorId":successor,"dispatchId":request["dispatchId"],"output":"One reviewed paragraph."})));
    assert_eq!(completed["preparation"]["state"], "completed");
    assert_eq!(completed["preparation"]["output"], "One reviewed paragraph.");
    assert_eq!(p.post(&format!("{uri}/close"), &t.bob, json!({"version":2,"successorId":successor})).0, 409);
    assert_eq!(p.post(&finish, &t.bob, json!({"version":2,"successorId":successor,"dispatchId":request["dispatchId"],"output":"Do not overwrite"})).0, 409);
    assert_eq!(p.ok(p.get(&uri, &t.bob))["preparation"], completed["preparation"]);
    assert_eq!(p.get(&uri, &t.rita).0, 404);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=handoff",t.c.w.org), &t.c.w.op));
    assert!(!audit.to_string().contains("One reviewed paragraph."));
    assert_eq!(trail(&p, &t).iter().filter(|(a, _, _)| a == "handoff.start").count(), 1);

    // The restore already contains the schema and completed result, but not this migration's ledger entry.
    drop(p);
    {
        let db = rusqlite::Connection::open(d.path().join("portal.db")).unwrap();
        assert_eq!(db.execute("DELETE FROM schema_migrations WHERE name='p43_handoff_dispatch'", []).unwrap(), 1);
    }
    let p = start_at(d.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&uri, &t.bob))["preparation"], completed["preparation"]);
    assert_eq!(p.get(&uri, &t.rita).0, 404);
    assert_eq!(p.post(&start, &t.bob, request.clone()).0, 409);
    assert_eq!(p.post(&finish, &t.bob, json!({"version":2,"successorId":successor,"dispatchId":request["dispatchId"],"output":"Do not overwrite"})).0, 409);
    assert_eq!(trail(&p, &t).iter().filter(|(a, _, _)| a == "handoff.start").count(), 1);
}

#[test]
fn closing_an_unconfirmed_attempt_preserves_its_receipt_and_never_reuses_it() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_close_uncertain", &[]);
    p.ok(p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version":version})));
    let uri = format!("{}/{id}/continuation", base(&t));
    let second = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email":"bob@acme.test","password":"correct horse"}))))["token"]
        .as_str().unwrap().to_owned();
    assert_ne!(second, t.bob);
    let request = json!({"version":2,"requestId":"first","instruction":"Draft a synthetic release summary."});
    let prepared = p.ok(p.post(&format!("{uri}/prepare"), &t.bob, request.clone()));
    let successor = prepared["preparation"]["successorId"].as_str().unwrap();
    let close = json!({"version":2,"successorId":successor});
    let path = format!("{uri}/close");
    let read = format!("{uri}/closed/{successor}");
    assert_eq!(p.post(&path, &t.bob, close.clone()).0, 409, "cannot close a draft as a started attempt");
    let start = json!({"version":2,"successorId":successor,"dispatchId":"original-dispatch"});
    p.ok(p.post(&format!("{uri}/start"), &t.bob, start.clone()));
    let live = p.ok(p.get(&uri, &second));
    assert_eq!(live["supportsCloseUnconfirmed"], true);
    assert_eq!(live["preparation"]["state"], "unconfirmed");
    assert_eq!(p.post(&path, &t.rita, close.clone()).0, 404);
    assert_eq!(p.post(&path, &second, json!({"version":1,"successorId":successor})).0, 409);
    let closed = p.ok(p.post(&path, &second, close.clone()))["closedAttempt"].clone();
    assert_eq!(closed["successorId"], successor);
    assert_eq!(closed["state"], "closed_unconfirmed");
    assert_eq!(closed["startedAt"], live["preparation"]["startedAt"]);
    assert!(closed["closedAt"].as_i64().is_some());
    assert!(!closed.to_string().contains("original-dispatch"));
    assert!(!closed.to_string().contains("Draft a synthetic"));
    assert_eq!(p.get(&read, &t.rita).0, 404);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&read, &t.bob))["closedAttempt"], closed);
    assert!(p.ok(p.get(&uri, &second))["preparation"].is_null());
    assert_eq!(p.post(&format!("{uri}/prepare"), &t.bob, request).0, 409);
    let pending = p.post(&format!("{uri}/prepare"), &t.bob,
        json!({"version":2,"requestId":"separate","instruction":"Review the synthetic summary instead."}));
    assert_eq!((pending.0, reason(&pending)), (409, "review_closed_attempt"));
    assert_eq!(p.ok(p.get(&uri, &second))["closedAttempt"], closed);
    let new = p.ok(p.post(&format!("{uri}/prepare"), &t.bob,
        json!({"version":2,"requestId":"separate","afterClosedSuccessorId":successor,"instruction":"Review the synthetic summary instead."})))["preparation"].clone();
    assert_ne!(new["successorId"], successor);
    assert_eq!(p.ok(p.post(&path, &second, close))["closedAttempt"], closed, "lost close response can be checked without changing the new draft");
    assert_eq!(p.post(&format!("{uri}/start"), &t.bob, start).0, 409);
    let finish = json!({"version":2,"successorId":successor,"dispatchId":"original-dispatch","output":"Late fixture output"});
    assert_eq!(p.post(&format!("{uri}/finish"), &t.bob, finish).0, 409);
    assert_eq!(p.ok(p.get(&uri, &second))["preparation"], new);
    let history = trail(&p, &t);
    assert_eq!(history.iter().filter(|(a, _, _)| a == "handoff.close_unconfirmed").count(), 1);
    assert_eq!(history.iter().filter(|(a, _, _)| a == "handoff.start").count(), 1);

    let new_dispatch = p.ok(p.post(&format!("{uri}/start"), &second,
        json!({"version":2,"successorId":new["successorId"],"dispatchId":"new-dispatch"})));
    assert_eq!(new_dispatch["dispatch"]["dispatchId"], "new-dispatch");
    let finished = p.ok(p.post(&format!("{uri}/finish"), &second,
        json!({"version":2,"successorId":new["successorId"],"dispatchId":"new-dispatch","output":"A single separate result."})));
    assert_eq!(finished["preparation"]["output"], "A single separate result.");
    assert_eq!(p.ok(p.get(&read, &t.bob))["closedAttempt"], closed);
}

#[test]
fn a_concurrent_close_and_finish_have_exactly_one_winner() {
    let p = start();
    let t = team(&p);
    let (id, version) = offer(&p, &t, "run_close_race", &[]);
    p.ok(p.post(&format!("{}/{id}/accept", base(&t)), &t.bob, json!({"version":version})));
    let uri = format!("{}/{id}/continuation", base(&t));
    let second = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email":"bob@acme.test","password":"correct horse"}))))["token"]
        .as_str().unwrap().to_owned();
    let draft = p.ok(p.post(&format!("{uri}/prepare"), &t.bob,
        json!({"version":2,"requestId":"fixture","instruction":"Draft a fixture result."})));
    let successor = draft["preparation"]["successorId"].as_str().unwrap();
    p.ok(p.post(&format!("{uri}/start"), &t.bob, json!({"version":2,"successorId":successor,"dispatchId":"one"})));
    let close = || p.post(&format!("{uri}/close"), &second, json!({"version":2,"successorId":successor}));
    let finish = || p.post(&format!("{uri}/finish"), &t.bob, json!({"version":2,"successorId":successor,"dispatchId":"one","output":"Finished once."}));
    let (closed, finished) = std::thread::scope(|s| {
        let closing = s.spawn(close);
        let finished = finish();
        (closing.join().unwrap(), finished)
    });
    let status = p.ok(p.get(&uri, &t.bob))["preparation"].clone();
    match (closed.0, finished.0) {
        (200, 409) => {
            assert!(status.is_null());
            assert_eq!(p.ok(p.get(&format!("{uri}/closed/{successor}"), &t.bob))["closedAttempt"]["state"], "closed_unconfirmed");
        }
        (409, 200) => {
            assert_eq!(status["state"], "completed");
            assert_eq!(status["output"], "Finished once.");
            assert_eq!(p.get(&format!("{uri}/closed/{successor}"), &t.bob).0, 404);
            assert_eq!(close().0, 409);
        }
        _ => panic!("unexpected close/finish status: {}, {}", closed.0, finished.0),
    }
}

#[test]
fn an_offer_reads_for_its_two_people_while_they_can_open_the_project() {
    let p = start();
    let t = team(&p);
    let (id, _) = offer(&p, &t, "run_left", &[&t.eng_snap]);
    let one = format!("{}/{id}", base(&t));
    p.ok(p.delete(&format!("/projects/{}/members/{}", t.c.w.project, t.bob_id), &t.c.w.op));
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", t.c.w.eng, t.bob_id), &t.c.w.op));
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.bob).0, 404);
    assert_eq!(p.get(&one, &t.bob).0, 404);
    assert_eq!(p.ok(p.get(&base(&t), &t.bob))["received"], json!([]));
    // they can still turn it down, and the answer carries the offer's state without its words
    let done = p.ok(p.post(&format!("{one}/decline"), &t.bob, json!({"version": 1})))["handoff"].clone();
    assert_eq!((done["id"].as_str(), done["status"].as_str(), done["version"].as_i64()), (Some(id.as_str()), Some("declined"), Some(2)));
    for words in ["Release notes", "waiting on tone", "Collect changes", "Formal", "Write the draft", "preview script", "Test log"] {
        assert!(!done.to_string().contains(words), "{words}: {done}");
    }
    // its owner still reads it whole
    assert_eq!(p.ok(p.get(&one, &t.rita))["handoff"]["task"], "Release notes for 1.4");

    // someone who left the organization has no offers there
    let (id, _) = offer_again(&p, &t);
    p.ok(p.delete(&format!("/orgs/{}/members/{}", t.c.w.org, t.bob_id), &t.c.w.op));
    let bob = p.login("bob@acme.test");
    assert_eq!(p.get(&format!("{}/{id}", base(&t)), &bob).0, 404);
    assert_eq!(p.post(&format!("{}/{id}/decline", base(&t)), &bob, json!({"version": 1})).0, 404);
}

/// Seats bob in the project once more and offers him a second run.
fn offer_again(p: &TestPortal, t: &Team) -> (String, i64) {
    p.ok(p.post(&format!("/workspaces/{}/members", t.c.w.eng), &t.c.w.op, json!({"userId": t.bob_id, "role": "member"})));
    p.ok(p.post(&format!("/projects/{}/members", t.c.w.project), &t.c.w.op, json!({"userId": t.bob_id, "role": "member"})));
    offer(p, t, "run_second", &[])
}
